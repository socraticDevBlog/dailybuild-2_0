/**
 * Fairweather Web — application bootstrap.
 *
 * Wires together: settings persistence, Open-Meteo (global forecast),
 * regional alert providers (US/NWS, CA/ECCC, …) and regional radar providers
 * (US/IEM, CA/ECCC WMS, global/RainViewer). All region-specific behavior is
 * routed through the registries — this file contains no region conditionals.
 */

import { loadSettings, saveSettings, hasSavedSettings, MAX_FAVORITE_LOCATIONS, ThemeId } from './state.js';
import { searchLocations, fetchWeather, fetchAirQuality, fetchMarine, fetchFlood } from './services/openMeteo.js';
import { detectCurrentLocation } from './services/geolocation.js';
import { alertProviderFor } from './services/alerts/registry.js';
import { radarProviderFor } from './services/radar/registry.js';
import { UnitSystem, defaultUnitsForCountry } from './core/units.js';
import { renderOverview } from './ui/overview.js';
import { renderForecast } from './ui/forecast.js';
import { renderAirQuality, renderMarine, renderFlood } from './ui/extras.js';
import { fetchMarsWeather } from './services/space.js';
import { fetchNearestRiver } from './services/river.js';
import { renderMars, renderMoon } from './ui/space.js';
import { mutedNote } from './ui/dom.js';
import { renderAlerts, notifyNewAlerts } from './ui/alerts.js';
import { initMap, focusLocation, renderAlertAreas, invalidateMapSize } from './ui/map.js';

const $ = (id) => document.getElementById(id);

let settings = loadSettings();
let snapshot = null;
let extras = { airQuality: null, marine: null, flood: null };
let mars = null;
let alerts = [];
const seenAlertIds = new Set();
let refreshTimer = null;
let abortController = null;

// ---------- Boot ----------

initMap();
applyTheme();
rebuildLocationSelect();
bindUi();
if (hasSavedSettings()) {
  refreshAll();
  restartRefreshTimer();
} else {
  // First visit — ask the browser for the user's location; fall back to the
  // default location if unsupported, denied, or timed out.
  bootWithCurrentLocation();
}

async function bootWithCurrentLocation() {
  $('status-updated').textContent = 'Detecting your location…';
  const loc = await detectCurrentLocation();
  if (loc) {
    settings.locations = [loc];
    settings.activeLocationIndex = 0;
    // Default to Celsius unless the detected country uses Fahrenheit.
    const units = defaultUnitsForCountry(loc.countryCode);
    if (units) settings.units = units;
    saveSettings(settings);
    rebuildLocationSelect();
    updateUnitsButton();
  }
  refreshAll();
  restartRefreshTimer();
}

function activeLocation() {
  return settings.locations[settings.activeLocationIndex];
}

// ---------- Data refresh ----------

async function refreshAll() {
  const loc = activeLocation();
  if (!loc) return;
  abortController?.abort();
  abortController = new AbortController();
  const { signal } = abortController;

  $('status-updated').textContent = `Updating ${loc.displayName}…`;
  try {
    snapshot = await fetchWeather(loc, signal);
    renderOverview(snapshot, settings.units);
    renderForecast(snapshot, settings.units);
    await focusLocation(loc, { signal });
    await refreshAlerts(loc, signal);
    await refreshExtras(loc, signal);
    await refreshSpace(signal);
    $('status-updated').textContent =
      `Updated ${new Date().toLocaleTimeString()} • ${loc.displayName}`;
    renderLocationsTable();
  } catch (err) {
    if (err.name === 'AbortError') return;
    $('status-updated').textContent = `Error: ${err.message}`;
  }
}

/** Extras tab data — each source fails independently (allSettled). */
async function refreshExtras(loc, signal) {
  const [aq, marine, flood] = await Promise.allSettled([
    fetchAirQuality(loc, signal),
    fetchMarine(loc, signal),
    fetchFlood(loc, signal),
  ]);
  if (signal.aborted) return;
  extras = {
    airQuality: aq.status === 'fulfilled' ? aq.value : null,
    marine: marine.status === 'fulfilled' ? marine.value : null,
    flood: flood.status === 'fulfilled' ? flood.value : null,
  };
  // River name: nearest hydrometric station (ECCC, Canada) or named waterway
  // (OSM/Overpass, global fallback) to the flood grid cell.
  // Non-fatal — discharge still renders when the lookup fails.
  if (extras.flood && Number.isFinite(extras.flood.latitude) && Number.isFinite(extras.flood.longitude)) {
    try {
      extras.flood.river = await fetchNearestRiver(extras.flood.latitude, extras.flood.longitude, { signal });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      extras.flood.riverError = err.message;
    }
  }
  renderExtras(
    aq.status === 'rejected' ? aq.reason?.message ?? 'error' : '',
    marine.status === 'rejected' ? marine.reason?.message ?? 'error' : '',
    flood.status === 'rejected' ? flood.reason?.message ?? 'error' : '',
  );
}

function renderExtras(aqError = '', marineError = '', floodError = '') {
  renderAirQuality(extras.airQuality, settings.units, aqError);
  renderMarine(extras.marine, settings.units, marineError);
  renderFlood(extras.flood, settings.units, floodError);
}

/** Space tab — Mars (NASA InSight, fails independently) + Moon (local calc). */
async function refreshSpace(signal) {
  renderMoon();
  try {
    mars = await fetchMarsWeather(settings.nasaApiKey || 'DEMO_KEY', { signal });
    renderMars(mars, settings.units);
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    renderMars(null, settings.units, err.message);
  }
}

async function refreshAlerts(loc, signal) {
  // Region routing happens here — one line, no region conditionals.
  const provider = alertProviderFor(loc.countryCode);
  try {
    alerts = await provider.fetchAlertsForPoint(loc.latitude, loc.longitude, { signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    alerts = [];
    console.warn(`Alert provider ${provider.id} failed:`, err.message);
  }
  renderAlerts(alerts, provider.label);
  renderAlertAreas(alerts);
  notifyNewAlerts(alerts, seenAlertIds, settings.notificationsEnabled);
}

function restartRefreshTimer() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(refreshAll, settings.refreshIntervalMinutes * 60_000);
}

// ---------- UI wiring ----------

function bindUi() {
  document.querySelectorAll('.tabs button').forEach((btn) => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
  });
  $('alert-banner').addEventListener('click', () => selectTab('alerts'));

  $('location-select').addEventListener('change', (e) => {
    settings.activeLocationIndex = Number(e.target.value);
    saveSettings(settings);
    refreshAll();
  });
  $('btn-refresh').addEventListener('click', refreshAll);
  $('btn-units').addEventListener('click', () => {
    settings.units = settings.units === UnitSystem.US ? UnitSystem.METRIC : UnitSystem.US;
    saveSettings(settings);
    updateUnitsButton();
    if (snapshot) { renderOverview(snapshot, settings.units); renderForecast(snapshot, settings.units); }
    renderExtras();
    if (mars) renderMars(mars, settings.units);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F5') { e.preventDefault(); refreshAll(); }
  });

  // Add-location dialog
  $('btn-add-location').addEventListener('click', () => {
    $('add-location-dialog').showModal();
    $('location-search-input').focus();
  });
  $('btn-close-dialog').addEventListener('click', () => $('add-location-dialog').close());
  let searchTimer = null;
  $('location-search-input').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runLocationSearch(e.target.value), 350);
  });

  // Settings dialog
  $('btn-settings').addEventListener('click', () => {
    $('settings-theme').value = settings.theme;
    $('settings-refresh').value = settings.refreshIntervalMinutes;
    $('settings-notifications').checked = settings.notificationsEnabled;
    $('settings-nasa-key').value = settings.nasaApiKey ?? '';
    $('settings-dialog').showModal();
  });
  $('btn-close-settings').addEventListener('click', () => $('settings-dialog').close());
  $('btn-save-settings').addEventListener('click', () => {
    settings.theme = $('settings-theme').value;
    settings.refreshIntervalMinutes = Math.min(240, Math.max(1, Number($('settings-refresh').value) || 15));
    settings.notificationsEnabled = $('settings-notifications').checked;
    settings.nasaApiKey = $('settings-nasa-key').value.trim();
    saveSettings(settings);
    applyTheme();
    restartRefreshTimer();
    refreshSpace(); // re-fetch Mars with the (possibly new) API key
    $('settings-dialog').close();
  });

  updateUnitsButton();
}

function selectTab(name) {
  document.querySelectorAll('.tabs button').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach((p) =>
    p.classList.toggle('active', p.id === `tab-${name}`));
  if (name === 'map') invalidateMapSize();
}

function updateUnitsButton() {
  $('btn-units').textContent = settings.units === UnitSystem.US ? 'Units: °F' : 'Units: °C';
}

function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
}

// ---------- Locations ----------

function rebuildLocationSelect() {
  const select = $('location-select');
  select.innerHTML = '';
  settings.locations.forEach((loc, i) => {
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = loc.displayName;
    select.appendChild(opt);
  });
  select.value = settings.activeLocationIndex;
}

async function runLocationSearch(query) {
  const results = $('location-search-results');
  results.innerHTML = '<p class="muted">Searching…</p>';
  try {
    const locs = await searchLocations(query);
    results.innerHTML = '';
    if (!locs.length) {
      results.innerHTML = '<p class="muted">No matching locations found.</p>';
      return;
    }
    for (const loc of locs) {
      const btn = document.createElement('button');
      btn.className = 'search-result';
      const region = [loc.admin1, loc.country].filter(Boolean).join(', ');
      btn.innerHTML = `<div></div><div class="sr-region"></div>`;
      btn.querySelector('div').textContent = loc.name;
      btn.querySelector('.sr-region').textContent = region;
      btn.addEventListener('click', () => addLocation(loc));
      results.appendChild(btn);
    }
  } catch (err) {
    results.innerHTML = '';
    results.appendChild(mutedNote(`Search failed: ${err.message}`));
  }
}

function addLocation(loc) {
  if (settings.locations.length >= MAX_FAVORITE_LOCATIONS) {
    alert(`Maximum ${MAX_FAVORITE_LOCATIONS} favorite locations reached.`);
    return;
  }
  if (settings.locations.some((l) => l.id === loc.id)) {
    $('add-location-dialog').close();
    return;
  }
  settings.locations.push(loc);
  settings.activeLocationIndex = settings.locations.length - 1;
  saveSettings(settings);
  rebuildLocationSelect();
  $('add-location-dialog').close();
  $('location-search-input').value = '';
  $('location-search-results').innerHTML = '';
  refreshAll();
}

function removeLocation(index) {
  settings.locations.splice(index, 1);
  if (!settings.locations.length) {
    settings = { ...settings, locations: [] };
    saveSettings(settings);
    location.reload();
    return;
  }
  settings.activeLocationIndex = Math.min(settings.activeLocationIndex, settings.locations.length - 1);
  saveSettings(settings);
  rebuildLocationSelect();
  refreshAll();
}

/** Locations table — shows each location's regional alert + radar providers. */
function renderLocationsTable() {
  const tbody = document.querySelector('#locations-table tbody');
  tbody.innerHTML = '';
  $('locations-count').textContent = `(${settings.locations.length}/${MAX_FAVORITE_LOCATIONS})`;
  settings.locations.forEach((loc, i) => {
    const alertProvider = alertProviderFor(loc.countryCode);
    const radarProvider = radarProviderFor(loc.countryCode);
    const tr = document.createElement('tr');
    if (i === settings.activeLocationIndex) tr.className = 'active-location';
    tr.innerHTML =
      `<td></td><td></td><td></td><td></td><td><button title="Remove">✕</button></td>`;
    const cells = tr.querySelectorAll('td');
    cells[0].textContent = loc.displayName;
    cells[1].textContent = [loc.admin1, loc.countryCode].filter(Boolean).join(', ');
    cells[2].textContent = alertProvider.id === 'none' ? '—' : alertProvider.label;
    cells[3].textContent = radarProvider.label;
    cells[4].querySelector('button').addEventListener('click', (e) => {
      e.stopPropagation();
      removeLocation(i);
    });
    tr.addEventListener('click', () => {
      settings.activeLocationIndex = i;
      saveSettings(settings);
      rebuildLocationSelect();
      refreshAll();
    });
    tbody.appendChild(tr);
  });
}
