/**
 * Map tab — Leaflet map with region-aware radar layer, optional infrared
 * cloud overlay (NASA GIBS, satellite picked by longitude), and alert polygons.
 *
 * Radar layer is chosen by the radar registry from the active location's
 * country code (US → IEM NEXRAD, CA → ECCC WMS, elsewhere → RainViewer),
 * with a manual override dropdown. Alert areas come from whichever alert
 * provider served the location; clicking a polygon shows its details.
 * Stacking: base map < clouds (z 1) < radar (z 2) < alert polygons.
 */

import { radarProviderFor, registeredRadarProviders, globalRadarFallback } from '../services/radar/registry.js';
import { createCloudLayer } from '../services/satellite.js';

const $ = (id) => document.getElementById(id);

let map = null;
let baseLayer = null;
let radarLayer = null;
let cloudLayer = null;
let alertLayer = null;
let marker = null;
let currentProviderId = null;
let radarOverride = 'auto';
let lastCountryCode = '';
let lastLocation = null;
let cloudsEnabled = false;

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
}

/** Point the map at a location and swap in the right regional radar layer. */
export async function focusLocation(location, { signal } = {}) {
  lastCountryCode = location.countryCode;
  lastLocation = location;
  map.setView([location.latitude, location.longitude], 7);
  if (marker) map.removeLayer(marker);
  marker = L.marker([location.latitude, location.longitude])
    .addTo(map)
    .bindPopup(location.displayName);
  await refreshRadar(location.countryCode, signal);
  await refreshClouds(location, signal);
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
    radarLayer.setZIndex(2); // above the cloud overlay (z 1), below alert polygons
  } catch (err) {
    $('radar-attribution').textContent = `Radar unavailable: ${err.message}`;
  }
}

/** Infrared cloud overlay (NASA GIBS) — satellite picked by longitude. */
async function refreshClouds(location, signal) {
  if (cloudLayer) { map.removeLayer(cloudLayer); cloudLayer = null; }
  if (!cloudsEnabled) { $('clouds-attribution').textContent = ''; return; }
  try {
    const { layer, satellite, time } = await createCloudLayer(L, location.longitude, { signal });
    cloudLayer = layer;
    cloudLayer.addTo(map);
    cloudLayer.setZIndex(1); // above the base map, below radar
    $('clouds-attribution').textContent =
      `Clouds: NASA GIBS ${satellite.id} infrared • frame ${time.slice(11, 16)} UTC`;
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    $('clouds-attribution').textContent = `Clouds unavailable: ${err.message}`;
  }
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

export function invalidateMapSize() {
  // Leaflet needs a size recalc when its tab becomes visible.
  setTimeout(() => map?.invalidateSize(), 50);
}
