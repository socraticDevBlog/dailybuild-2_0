/**
 * Boot test for the extra map overlays (GIBS precipitation/snow, SWPC aurora)
 * and the natural-hazards layer (USGS + EONET).
 *
 * Executes the bundled app in a Node vm, then simulates:
 *   1. boot — clouds ON by default (GIBS probes), but extra overlays and
 *      hazards off (no SWPC/USGS/EONET traffic)
 *   2. overlay dropdown → 'precip' — probes GIBS IMERG, tile layer at z 2
 *   3. overlay dropdown → 'aurora' — fetches SWPC, creates circle markers
 *   4. overlay dropdown → 'off' — no new probes
 *   5. hazards checkbox → fetches USGS + EONET, creates hazard markers
 *
 * Run: node tests/overlays_boot_test.mjs
 */

import assert from 'node:assert/strict';
import { readFileSync, unlinkSync } from 'node:fs';
import vm from 'node:vm';
import { buildBundle } from '../tools/build_bundle.mjs';

// ---- Build the bundle and extract the app script ----
const { outAbs } = buildBundle({ out: 'tests/.tmp_overlays_bundle.html' });
const html = readFileSync(outAbs, 'utf8');
unlinkSync(outAbs);
const appScript = html.slice(
  html.indexOf('/*APP-BUNDLE-START*/'), html.indexOf('/*APP-BUNDLE-END*/'));

// ---- Stubs ----
function deepStub() {
  const fn = function () { return proxy; };
  const proxy = new Proxy(fn, {
    get(_t, prop) {
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === 'then') return undefined;
      return proxy;
    },
    apply() { return proxy; },
    set() { return true; },
    has() { return false; },
  });
  return proxy;
}

function makeElement() {
  return {
    listeners: [], value: undefined, checked: false,
    addEventListener(type, fn) { if (type === 'change') this.listeners.push(fn); },
    fire() { for (const fn of this.listeners) fn({ target: this }); },
  };
}
const elements = {
  'chk-clouds-layer': makeElement(),
  'overlay-source': makeElement(),
  'chk-hazards-layer': makeElement(),
};

// Mini DOM element so popup textContent can be asserted (popups are now
// DOM elements, not HTML strings).
class MiniElement {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.className = ''; this.textContent = '';
    this.value = ''; this._html = []; this.listeners = {};
  }
  set innerHTML(v) { this._html.push(String(v)); this.children = []; }
  get innerHTML() { return this._html[this._html.length - 1] ?? ''; }
  appendChild(c) { this.children.push(c); return c; }
  append(...cs) { this.children.push(...cs); }
  addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
  querySelector() { return new MiniElement('div'); }
  querySelectorAll() { return Array.from({ length: 5 }, () => new MiniElement('td')); }
}

const documentStub = {
  getElementById: (id) => elements[id] ?? deepStub(),
  createElement: (tag) => new MiniElement(tag),
  querySelector: () => deepStub(),
  querySelectorAll: () => deepStub(),
  addEventListener: () => {},
  documentElement: { dataset: {} },
};

// Track Leaflet layers: tile layers (url/opts/zIndex), groups, circle markers.
const tileLayers = [];
const circleMarkers = [];
const L = new Proxy(function () {}, {
  get(_t, prop) {
    if (prop === 'tileLayer') {
      return (url, opts) => {
        const layer = {
          url, opts, zIndex: null,
          addTo() { return layer; },
          setZIndex(z) { layer.zIndex = z; },
        };
        tileLayers.push(layer);
        return layer;
      };
    }
    if (prop === 'layerGroup') {
      return () => {
        const g = { markers: [], addTo() { return g; } };
        return g;
      };
    }
    if (prop === 'circleMarker') {
      return (latlon, opts) => {
        const m = {
          latlon, opts, popup: null,
          bindPopup(t) { m.popup = t; return m; },
          addTo(group) { if (group?.markers) group.markers.push(m); return m; },
        };
        circleMarkers.push(m);
        return m;
      };
    }
    return deepStub();
  },
});

const fixture = (name) => JSON.parse(
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const forecastFixture = fixture('openmeteo_toronto.json');
const extrasFixtures = {
  'air-quality-api.open-meteo.com': fixture('openmeteo_airquality_berlin.json'),
  'marine-api.open-meteo.com': fixture('openmeteo_marine_baltic.json'),
  'flood-api.open-meteo.com': fixture('openmeteo_flood_berlin.json'),
};
const insightFixture = JSON.parse(
  readFileSync(new URL('./fixtures/nasa_insight_mars.json', import.meta.url), 'utf8'));
const overpassFixture = JSON.parse(
  readFileSync(new URL('./fixtures/overpass_rivers_berlin.json', import.meta.url), 'utf8'));

const fetchCalls = [];
let gibsProbes = 0;
const fetchStub = async (url, opts) => {
  const u = String(url);
  fetchCalls.push({ url: u, method: opts?.method ?? 'GET' });
  if (u.includes('api.nasa.gov')) {
    return { ok: true, status: 200, json: async () => insightFixture };
  }
  if (u.includes('overpass')) {
    return { ok: true, status: 200, json: async () => overpassFixture };
  }
  if (u.includes('gibs.earthdata.nasa.gov')) {
    gibsProbes++; // simulate latency: first two probed frames don't exist
    return { ok: gibsProbes >= 3 };
  }
  if (u.includes('services.swpc.noaa.gov')) {
    return { ok: true, status: 200, json: async () => fixture('swpc_aurora_sample.json') };
  }
  if (u.includes('earthquake.usgs.gov')) {
    return { ok: true, status: 200, json: async () => fixture('usgs_quakes_sample.json') };
  }
  if (u.includes('eonet.gsfc.nasa.gov')) {
    return { ok: true, status: 200, json: async () => fixture('eonet_events_sample.json') };
  }
  for (const [host, f] of Object.entries(extrasFixtures)) {
    if (u.includes(host)) return { ok: true, status: 200, json: async () => f };
  }
  if (u.includes('api.open-meteo.com')) {
    return { ok: true, status: 200, json: async () => forecastFixture };
  }
  if (u.includes('api.weather.gov')) {
    return { ok: true, status: 200, json: async () => ({ features: [] }) };
  }
  if (u.includes('hydrometric-stations')) {
    // River-name lookup (ECCC) — empty outside Canada, Overpass fixture takes over.
    return { ok: true, status: 200, json: async () => ({ features: [] }) };
  }
  throw new Error(`unexpected fetch in overlays boot test: ${u}`);
};

const sandbox = {
  console,
  document: documentStub,
  window: {},
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  L,
  fetch: fetchStub,
  alert: () => {},
  location: { reload: () => {} },
  setInterval: () => 0,
  clearInterval: () => {},
  setTimeout,
  clearTimeout,
  crypto,
  URL,
  URLSearchParams,
  AbortController,
  Date,
};
vm.createContext(sandbox);
vm.runInContext(appScript, sandbox, { filename: 'fairweather-bundle.js' });
await new Promise((r) => setTimeout(r, 150));

const callsTo = (substr) => fetchCalls.filter((c) => c.url.includes(substr));

// ---- 1. Boot: clouds on by default; extra overlays/hazards off ----
assert.ok(callsTo('gibs.earthdata.nasa.gov').length > 0,
  'clouds enabled by default probe GIBS at boot');
assert.ok(tileLayers.some((l) => l.url.includes('Clean_Infrared')),
  'cloud layer created at boot');
assert.equal(callsTo('services.swpc.noaa.gov').length, 0, 'no SWPC fetch at boot');
assert.equal(callsTo('earthquake.usgs.gov').length, 0, 'no USGS fetch at boot');
assert.equal(callsTo('eonet.gsfc.nasa.gov').length, 0, 'no EONET fetch at boot');
assert.equal(elements['overlay-source'].listeners.length, 1, 'overlay dropdown wired');
assert.equal(elements['chk-hazards-layer'].listeners.length, 1, 'hazards checkbox wired');
console.log('scenario 1 (boot): clouds on by default; extra overlays and hazards off — PASS');

// ---- 2. Overlay → precipitation (GIBS IMERG) ----
elements['overlay-source'].value = 'precip';
elements['overlay-source'].fire();
await new Promise((r) => setTimeout(r, 150));

const precipProbes = callsTo('gibs.earthdata.nasa.gov');
assert.ok(precipProbes.length >= 3, 'IMERG frames probed');
assert.ok(precipProbes.every((c) => c.method === 'HEAD' && c.url.endsWith('/0/0/0.png')),
  'probing uses HEAD on z0');
assert.ok(precipProbes.some((c) => c.url.includes('IMERG_Precipitation_Rate_30min')),
  'precipitation layer probed');
const precipLayer = tileLayers.find((l) => l.url.includes('IMERG'));
assert.ok(precipLayer, 'precipitation tile layer created');
assert.equal(precipLayer.zIndex, 2, 'overlay stacks above clouds (1), below radar (3)');
assert.match(precipLayer.url, /T\d{2}:\d{2}:00Z/, 'frame timestamp in URL');
console.log(`scenario 2 (precip): ${precipProbes.length} probes → IMERG layer at z 2 — PASS`);

// ---- 3. Overlay → aurora (SWPC) ----
const markersBefore = circleMarkers.length;
elements['overlay-source'].value = 'aurora';
elements['overlay-source'].fire();
await new Promise((r) => setTimeout(r, 150));

assert.equal(callsTo('services.swpc.noaa.gov').length, 1, 'SWPC aurora fetched');
const auroraMarkers = circleMarkers.slice(markersBefore);
assert.ok(auroraMarkers.length > 0, 'aurora circle markers created near Chicago');
assert.ok(auroraMarkers.every((m) => m.popup?.textContent?.includes('Aurora probability')),
  'markers carry probability popups as DOM elements with textContent');
console.log(`scenario 3 (aurora): SWPC fetched → ${auroraMarkers.length} markers — PASS`);

// ---- 4. Overlay → off: no new probes ----
const probesBefore = callsTo('gibs.earthdata.nasa.gov').length;
const swpcBefore = callsTo('services.swpc.noaa.gov').length;
elements['overlay-source'].value = 'off';
elements['overlay-source'].fire();
await new Promise((r) => setTimeout(r, 150));
assert.equal(callsTo('gibs.earthdata.nasa.gov').length, probesBefore, 'no new GIBS probes');
assert.equal(callsTo('services.swpc.noaa.gov').length, swpcBefore, 'no new SWPC fetch');
console.log('scenario 4 (off): overlay disabled cleanly — PASS');

// ---- 5. Hazards checkbox ----
const hazMarkersBefore = circleMarkers.length;
elements['chk-hazards-layer'].checked = true;
elements['chk-hazards-layer'].fire();
await new Promise((r) => setTimeout(r, 150));

assert.equal(callsTo('earthquake.usgs.gov').length, 1, 'USGS quakes fetched');
assert.equal(callsTo('eonet.gsfc.nasa.gov').length, 1, 'EONET events fetched');
const usgsCall = callsTo('earthquake.usgs.gov')[0].url;
assert.ok(usgsCall.includes('minlatitude=') && usgsCall.includes('maxlongitude='),
  'USGS queried with a bbox around the location');
const hazMarkers = circleMarkers.slice(hazMarkersBefore);
assert.ok(hazMarkers.length >= 5, `hazard markers created (got ${hazMarkers.length})`);
assert.ok(hazMarkers.some((m) => m.popup?.includes('USGS')), 'quake popups cite USGS');
console.log(`scenario 5 (hazards): USGS + EONET fetched → ${hazMarkers.length} markers — PASS`);

console.log('\nOVERLAYS BOOT TEST PASS');
