/**
 * Map tab — Leaflet map with region-aware radar layer, animated infrared
 * cloud overlay (NASA GIBS, satellite picked by longitude, latest frames
 * looped oldest → newest to show movement), extra GIBS/aurora overlays,
 * natural hazards (USGS + EONET), and alert polygons.
 *
 * Radar layer is chosen by the radar registry from the active location's
 * country code (US → IEM NEXRAD, CA → ECCC WMS, elsewhere → RainViewer),
 * with a manual override dropdown. Alert areas come from whichever alert
 * provider served the location; clicking a polygon shows its details.
 * Stacking: base map < clouds (z 1) < GIBS overlays (z 2) < radar (z 3)
 * < alert polygons; aurora/hazards are vector markers in the overlay pane.
 */

import { radarProviderFor, registeredRadarProviders, globalRadarFallback } from '../services/radar/registry.js';
import { createCloudLayers, createGibsOverlayLayer, CLOUD_OPACITY } from '../services/satellite.js';
import { fetchAurora, auroraPointsNear } from '../services/aurora.js';
import { fetchHazards } from '../services/hazards.js';

const $ = (id) => document.getElementById(id);

/** Dwell time per frame in the cloud movement loop (ms). Exported for tests. */
export const CLOUD_FRAME_MS = 800;

let map = null;
let baseLayer = null;
let radarLayer = null;
let cloudLayers = []; // one tile layer per frame, oldest first
let cloudTimer = null;
let cloudFrameIndex = 0;
let overlayLayer = null;
let hazardsLayer = null;
let alertLayer = null;
let marker = null;
let currentProviderId = null;
let radarOverride = 'auto';
let lastCountryCode = '';
let lastLocation = null;
let cloudsEnabled = true; // matches the checked checkbox in index.html
let overlayChoice = 'off';
let hazardsEnabled = false;

export function initMap() {
  map = L.map('map', { center: [39.5, -96.0], zoom: 4 });
  baseLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap contributors',
  }).addTo(map);
  alertLayer = L.layerGroup().addTo(map);

  // Populate radar override dropdown from the registry.
  const select = $('radar-source');
  for (const p of registeredRadarProviders()) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    select.appendChild(opt);
  }
  const off = document.createElement('option');
  off.value = 'off'; off.textContent = 'Off';
  select.appendChild(off);
  select.addEventListener('change', () => {
    radarOverride = select.value;
    if (currentProviderId) refreshRadar(lastCountryCode);
  });

  $('chk-alerts-layer').addEventListener('change', (e) => {
    if (e.target.checked) alertLayer.addTo(map); else map.removeLayer(alertLayer);
  });

  $('chk-clouds-layer').addEventListener('change', (e) => {
    cloudsEnabled = e.target.checked;
    if (lastLocation) refreshClouds(lastLocation);
  });

  $('overlay-source').addEventListener('change', (e) => {
    overlayChoice = e.target.value;
    if (lastLocation) refreshOverlay(lastLocation);
  });

  $('chk-hazards-layer').addEventListener('change', (e) => {
    hazardsEnabled = e.target.checked;
    if (lastLocation) refreshHazards(lastLocation);
  });
}

/** Point the map at a location and swap in the right regional radar layer. */
export async function focusLocation(location, { signal } = {}) {
  lastCountryCode = location.countryCode;
  lastLocation = location;
  map.setView([location.latitude, location.longitude], 7);
  if (marker) map.removeLayer(marker);
  // Popup content as a DOM element with textContent — displayName originates
  // from external geocoding services and must never be interpreted as HTML.
  const popupEl = document.createElement('div');
  popupEl.textContent = location.displayName;
  marker = L.marker([location.latitude, location.longitude])
    .addTo(map)
    .bindPopup(popupEl);
  await refreshRadar(location.countryCode, signal);
  await refreshClouds(location, signal);
  await refreshOverlay(location, signal);
  await refreshHazards(location, signal);
}

async function refreshRadar(countryCode, signal) {
  if (radarLayer) { map.removeLayer(radarLayer); radarLayer = null; }
  if (radarOverride === 'off') { $('radar-attribution').textContent = ''; return; }

  const provider = radarOverride === 'auto'
    ? radarProviderFor(countryCode)
    : registeredRadarProviders().find((p) => p.id === radarOverride) ?? globalRadarFallback;

  currentProviderId = provider.id;
  $('radar-attribution').textContent = `Radar: ${provider.label}`;
  try {
    radarLayer = provider.id === 'rainviewer'
      ? await provider.createLayerAsync(L, signal)
      : provider.createLayer(L);
    radarLayer.addTo(map);
    radarLayer.setZIndex(3); // above clouds (1) and GIBS overlays (2), below alert polygons
  } catch (err) {
    $('radar-attribution').textContent = `Radar unavailable: ${err.message}`;
  }
}

/**
 * Infrared cloud overlay (NASA GIBS) — satellite picked by longitude.
 * Loops the latest frames oldest → newest so cloud direction and speed
 * are visible; hidden frames stay loaded at opacity 0 so every frame is
 * browser-cached after the first pass.
 */
async function refreshClouds(location, signal) {
  stopCloudAnimation();
  if (!cloudsEnabled) { $('clouds-attribution').textContent = ''; return; }
  try {
    const { layers, satellite, times } = await createCloudLayers(L, location.longitude, { signal });
    cloudLayers = layers;
    for (const layer of cloudLayers) {
      layer.addTo(map);
      layer.setZIndex(1); // above the base map, below radar
    }
    cloudFrameIndex = 0;
    showCloudFrame(cloudFrameIndex);
    if (cloudLayers.length > 1) {
      cloudTimer = setInterval(() => {
        cloudFrameIndex = (cloudFrameIndex + 1) % cloudLayers.length;
        showCloudFrame(cloudFrameIndex);
      }, CLOUD_FRAME_MS);
      // Node timer objects carry unref(); browser interval IDs don't.
      // Unref so tests importing this module directly don't hang on it.
      cloudTimer.unref?.();
    }
    const stamp = (t) => t.slice(11, 16);
    const latest = stamp(times[times.length - 1]);
    $('clouds-attribution').textContent = times.length > 1
      ? `Clouds: NASA GIBS ${satellite.id} infrared • loop ${stamp(times[0])}–${latest} UTC`
      : `Clouds: NASA GIBS ${satellite.id} infrared • frame ${latest} UTC`;
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    $('clouds-attribution').textContent = `Clouds unavailable: ${err.message}`;
  }
}

/** Show one cloud frame, hiding the rest. */
function showCloudFrame(index) {
  cloudLayers.forEach((layer, i) => layer.setOpacity(i === index ? CLOUD_OPACITY : 0));
}

/** Stop the loop and remove every cloud frame layer from the map. */
function stopCloudAnimation() {
  if (cloudTimer) { clearInterval(cloudTimer); cloudTimer = null; }
  for (const layer of cloudLayers) map.removeLayer(layer);
  cloudLayers = [];
}

/** Extra map overlay: GIBS precipitation/snow tiles or the SWPC aurora oval. */
async function refreshOverlay(location, signal) {
  if (overlayLayer) { map.removeLayer(overlayLayer); overlayLayer = null; }
  if (overlayChoice === 'off') { $('overlay-attribution').textContent = ''; return; }
  try {
    if (overlayChoice === 'aurora') {
      const aurora = await fetchAurora(signal);
      const pts = auroraPointsNear(aurora.points, location.latitude, location.longitude);
      const group = L.layerGroup();
      for (const p of pts) {
        // DOM element + textContent; coerce the external value to a number.
        const pct = Number(p.value);
        const popupEl = document.createElement('div');
        popupEl.textContent = `Aurora probability: ${Number.isFinite(pct) ? pct : 0}%`;
        L.circleMarker([p.lat, p.lon], auroraStyle(p.value))
          .bindPopup(popupEl)
          .addTo(group);
      }
      overlayLayer = group;
      overlayLayer.addTo(map);
      $('overlay-attribution').textContent =
        `Aurora: NOAA SWPC OVATION • forecast ${aurora.forecastAt.slice(11, 16)} UTC • ${pts.length} pts ≥10%`;
    } else {
      const { layer, time, label } = await createGibsOverlayLayer(L, overlayChoice, { signal });
      overlayLayer = layer;
      overlayLayer.addTo(map);
      overlayLayer.setZIndex(2); // above clouds (1), below radar (3)
      const stamp = time.length > 10 ? `${time.slice(11, 16)} UTC` : time;
      $('overlay-attribution').textContent = `${label}: NASA GIBS • frame ${stamp}`;
    }
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    $('overlay-attribution').textContent = `Overlay unavailable: ${err.message}`;
  }
}

/** Green → purple scale for aurora probability (percent). */
function auroraStyle(value) {
  const color = value >= 25 ? '#9c27b0' : value >= 15 ? '#3f51b5' : '#4caf50';
  return { radius: 4, color, weight: 1, fillColor: color, fillOpacity: 0.35 };
}

/** Natural hazards near the location (USGS quakes + NASA EONET events). */
async function refreshHazards(location, signal) {
  if (hazardsLayer) { map.removeLayer(hazardsLayer); hazardsLayer = null; }
  if (!hazardsEnabled) { $('hazards-attribution').textContent = ''; return; }
  try {
    const hazards = await fetchHazards(location.latitude, location.longitude, { signal });
    const group = L.layerGroup();
    for (const h of hazards) {
      // Text is HTML-escaped; the link URL must additionally pass scheme
      // validation — escaping alone does not stop javascript: URLs.
      const link = safeExternalUrl(h.url);
      const popup = `<strong>${escapeHtml(h.title)}</strong><br>` +
        `${escapeHtml([h.category, h.magnitude !== null ? `${h.magnitude}${h.magnitudeUnit}` : ''].filter(Boolean).join(' • '))}<br>` +
        `<em>${escapeHtml(h.source)}</em>` +
        (link ? `<br><a href="${escapeHtml(link)}" target="_blank" rel="noopener">Details</a>` : '');
      L.circleMarker([h.lat, h.lon], hazardStyle(h)).bindPopup(popup).addTo(group);
    }
    hazardsLayer = group;
    hazardsLayer.addTo(map);
    $('hazards-attribution').textContent =
      `Hazards: ${hazards.length} events nearby (USGS + NASA EONET)`;
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    $('hazards-attribution').textContent = `Hazards unavailable: ${err.message}`;
  }
}

function hazardStyle(h) {
  if (h.source === 'USGS') {
    const mag = h.magnitude ?? 0;
    const color = mag >= 6 ? '#b71c1c' : mag >= 4.5 ? '#e65100' : '#f9a825';
    return { radius: 7, color, weight: 1, fillColor: color, fillOpacity: 0.5 };
  }
  return { radius: 6, color: '#6a1b9a', weight: 1, fillColor: '#6a1b9a', fillOpacity: 0.4 };
}

/** Render alert polygons on the map with click-to-inspect popups. */
export function renderAlertAreas(alerts) {
  alertLayer.clearLayers();
  for (const a of alerts) {
    if (!a.geometry) continue;
    const color = { Extreme: '#7b0000', Severe: '#b71c1c', Moderate: '#e65100', Minor: '#f9a825' }[a.severity] ?? '#1565c0';
    L.geoJSON(a.geometry, {
      style: { color, weight: 2, fillColor: color, fillOpacity: 0.15 },
      onEachFeature: (feature, layer) => {
        layer.bindPopup(
          `<strong>${escapeHtml(a.event)}</strong><br>${escapeHtml(a.areaDesc)}<br>` +
          `<em>${escapeHtml(a.senderName)}</em>`);
      },
    }).addTo(alertLayer);
  }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

/**
 * Validate an external URL for use in a link href. Returns the normalized
 * URL for http/https only, or null for anything else (javascript:, data:,
 * protocol-relative, malformed, empty). Exported for unit tests.
 */
export function safeExternalUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
    return null;
  } catch {
    return null;
  }
}

export function invalidateMapSize() {
  // Leaflet needs a size recalc when its tab becomes visible.
  setTimeout(() => map?.invalidateSize(), 50);
}
