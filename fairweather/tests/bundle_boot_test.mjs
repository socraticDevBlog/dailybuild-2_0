/**
 * Boot test for the single-file bundle.
 *
 * Executes the ENTIRE bundled app — all 21 modules, main.js startup, and one
 * full refresh cycle (forecast fetch → parse → render → alert provider fetch)
 * — inside a Node vm with stubbed DOM/Leaflet/fetch. This catches module
 * wiring bugs (bad import/export transforms, name collisions, missing
 * exports) that syntax checks cannot.
 *
 * Run: node tests/bundle_boot_test.mjs
 */

import assert from 'node:assert/strict';
import { readFileSync, unlinkSync } from 'node:fs';
import vm from 'node:vm';
import { buildBundle } from '../tools/build_bundle.mjs';

// ---- Build the bundle and extract the app script ----
const { outAbs, moduleCount } = buildBundle({ out: 'tests/.tmp_bundle.html' });
const html = readFileSync(outAbs, 'utf8');
unlinkSync(outAbs); // temp artifact no longer needed
const start = html.indexOf('/*APP-BUNDLE-START*/');
const end = html.indexOf('/*APP-BUNDLE-END*/');
assert.ok(start > 0 && end > start, 'bundle markers present');
const appScript = html.slice(start, end);
console.log(`bundle: ${moduleCount} modules, app script ${(appScript.length / 1024).toFixed(1)} KB`);

// ---- Stubs ----

/** Deep auto-vivifying stub: any property access / call / assignment works. */
function deepStub() {
  const fn = function () { return proxy; };
  const proxy = new Proxy(fn, {
    get(_t, prop) {
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === 'then') return undefined; // never look like a thenable
      return proxy;
    },
    apply() { return proxy; },
    set() { return true; },
    has() { return false; },
  });
  return proxy;
}

const documentStub = {
  getElementById: () => deepStub(),
  createElement: () => deepStub(),
  querySelector: () => deepStub(),
  querySelectorAll: () => deepStub(),
  addEventListener: () => {},
  documentElement: { dataset: {} },
};

const fetchCalls = [];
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
const fetchStub = async (url) => {
  const u = String(url);
  fetchCalls.push(u);
  if (u.includes('overpass')) {
    return { ok: true, status: 200, json: async () => overpassFixture };
  }
  if (u.includes('gibs.earthdata.nasa.gov')) {
    return { ok: true }; // HEAD frame probes — clouds are enabled by default
  }
  if (u.includes('api.nasa.gov')) {
    return { ok: true, status: 200, json: async () => insightFixture };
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
  if (u.includes('rainviewer')) {
    return { ok: true, status: 200, json: async () => ({
      host: 'https://tilecache.rainviewer.com',
      radar: { past: [{ path: '/v2/radar/000', time: 1 }] },
    }) };
  }
  throw new Error(`unexpected fetch in boot test: ${u}`);
};

const sandbox = {
  console,
  document: documentStub,
  window: {}, // no Notification → notifyNewAlerts exits early
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  L: deepStub(),
  fetch: fetchStub,
  alert: () => {},
  location: { reload: () => {} },
  setInterval: () => 0, // don't keep the process alive
  clearInterval: () => {},
  setTimeout,
  clearTimeout,
  crypto,
  URL,
  URLSearchParams,
  AbortController,
};
vm.createContext(sandbox);

// ---- Execute the bundle ----
vm.runInContext(appScript, sandbox, { filename: 'fairweather-bundle.js' });

// Let the async refresh cycle (fetch → parse → render) settle.
await new Promise((r) => setTimeout(r, 150));

// ---- Assertions ----
assert.ok(
  fetchCalls.some((u) => u.includes('api.open-meteo.com/v1/forecast')),
  'boot should fetch a forecast through the bundled openMeteo module',
);
assert.ok(
  fetchCalls.some((u) => u.includes('api.weather.gov/alerts/active')),
  'boot should route Chicago (US) to the bundled NWS alert provider',
);
assert.ok(
  !fetchCalls.some((u) => u.includes('api.weather.gc.ca') && !u.includes('hydrometric-stations')),
  'US location must NOT hit the ECCC alert provider (registry routing); ' +
    'the hydrometric station lookup is location-agnostic and answers empty outside Canada',
);

console.log('fetch calls made by the bundle:');
for (const u of fetchCalls) console.log('  -', u.slice(0, 110));
console.log('\nBOOT TEST PASS — bundle executes end-to-end (modules, registry routing, parsers, render cycle)');
