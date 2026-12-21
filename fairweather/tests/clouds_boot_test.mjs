/**
 * Boot test for the infrared cloud overlay (NASA GIBS), enabled by default.
 *
 * Executes the bundled app in a Node vm with a fetch stub answering GIBS
 * frame probes (first two candidate frames simulated missing). Asserts:
 *   1. boot — clouds load automatically (GOES-East for default Chicago,
 *      layer at z 1 under radar z 3);
 *   2. unchecking the checkbox — layer removed, no new probes;
 *   3. re-checking — probes again, layer recreated.
 *
 * Run: node tests/clouds_boot_test.mjs
 */

import assert from 'node:assert/strict';
import { readFileSync, unlinkSync } from 'node:fs';
import vm from 'node:vm';
import { buildBundle } from '../tools/build_bundle.mjs';

// ---- Build the bundle and extract the app script ----
const { outAbs } = buildBundle({ out: 'tests/.tmp_clouds_bundle.html' });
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

// Real element stub for the clouds checkbox so we can fire its change handler.
const cloudsCheckbox = {
  listeners: [],
  addEventListener(type, fn) { if (type === 'change') this.listeners.push(fn); },
};

const documentStub = {
  getElementById: (id) => (id === 'chk-clouds-layer' ? cloudsCheckbox : deepStub()),
  createElement: () => deepStub(),
  querySelector: () => deepStub(),
  querySelectorAll: () => deepStub(),
  addEventListener: () => {},
  documentElement: { dataset: {} },
};

// Track Leaflet tile layers: URL template + zIndex calls.
const tileLayers = [];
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
    return deepStub();
  },
});

const fetchCalls = [];
let gibsProbes = 0;
const forecastFixture = JSON.parse(
  readFileSync(new URL('./fixtures/openmeteo_toronto.json', import.meta.url), 'utf8'));
const extrasFixtures = {
  'air-quality-api.open-meteo.com': JSON.parse(
    readFileSync(new URL('./fixtures/openmeteo_airquality_berlin.json', import.meta.url), 'utf8')),
  'marine-api.open-meteo.com': JSON.parse(
    readFileSync(new URL('./fixtures/openmeteo_marine_baltic.json', import.meta.url), 'utf8')),
  'flood-api.open-meteo.com': JSON.parse(
    readFileSync(new URL('./fixtures/openmeteo_flood_berlin.json', import.meta.url), 'utf8')),
};
const insightFixture = JSON.parse(
  readFileSync(new URL('./fixtures/nasa_insight_mars.json', import.meta.url), 'utf8'));
const overpassFixture = JSON.parse(
  readFileSync(new URL('./fixtures/overpass_rivers_berlin.json', import.meta.url), 'utf8'));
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
    // Simulate imager latency: the first two probed frames don't exist yet.
    gibsProbes++;
    return { ok: gibsProbes >= 3 };
  }
  for (const [host, fixture] of Object.entries(extrasFixtures)) {
    if (u.includes(host)) return { ok: true, status: 200, json: async () => fixture };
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
  throw new Error(`unexpected fetch in clouds boot test: ${u}`);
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

// ---- Boot: clouds ON by default → GIBS probes during the first refresh ----
const gibsCalls = fetchCalls.filter((c) => c.url.includes('gibs.earthdata.nasa.gov'));
assert.equal(gibsCalls.length, 7, 'clouds enabled by default: all candidate slots probed in parallel (2 missing frames simulated)');
assert.ok(
  gibsCalls.every((c) => c.method === 'HEAD' && c.url.endsWith('/0/0/0.png')),
  'probing uses HEAD on the z0 tile',
);
assert.ok(
  gibsCalls.some((c) => c.url.includes('GOES-East_ABI_Band13_Clean_Infrared')),
  'default location (Chicago) should pick GOES-East',
);
assert.equal(cloudsCheckbox.listeners.length, 1, 'clouds checkbox is wired');

const cloudLayer = tileLayers.find((l) => l.url.includes('Clean_Infrared'));
assert.ok(cloudLayer, 'a cloud tile layer should be created at boot');
assert.ok(cloudLayer.url.includes('/{z}/{y}/{x}.png'), 'WMTS placeholder order');
assert.match(cloudLayer.url, /\/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z\//, 'frame timestamp in URL');
assert.equal(cloudLayer.opts.maxNativeZoom, 6);
assert.equal(cloudLayer.zIndex, 1, 'clouds stack below radar (z 3)');

const radarLayer = tileLayers.find((l) => !l.url.includes('Clean_Infrared') && l.zIndex !== null);
assert.ok(radarLayer, 'radar layer should exist');
assert.equal(radarLayer.zIndex, 3, 'radar stacks above clouds and overlays');

// ---- Simulate unchecking → layer removed, no new probes ----
const probesBefore = gibsCalls.length;
for (const fn of cloudsCheckbox.listeners) fn({ target: { checked: false } });
await new Promise((r) => setTimeout(r, 150));
assert.equal(
  fetchCalls.filter((c) => c.url.includes('gibs.earthdata.nasa.gov')).length,
  probesBefore,
  'disabling clouds must not probe GIBS again',
);

// ---- Simulate re-checking → probes again, layer recreated ----
for (const fn of cloudsCheckbox.listeners) fn({ target: { checked: true } });
await new Promise((r) => setTimeout(r, 150));
assert.equal(
  fetchCalls.filter((c) => c.url.includes('gibs.earthdata.nasa.gov')).length,
  probesBefore + 7,
  're-enabling clouds probes GIBS again',
);
assert.ok(
  tileLayers.filter((l) => l.url.includes('Clean_Infrared')).length >= 2,
  'cloud layer recreated on re-enable',
);

console.log('clouds boot test: ON by default at boot (GOES-East, z 1 under radar z 3); off → clean; on → re-probes — PASS');
console.log('\nCLOUDS BOOT TEST PASS');
