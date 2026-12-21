/**
 * Boot test for the first-run browser-geolocation path.
 *
 * Executes the bundled app in a Node vm with a stubbed navigator.geolocation
 * and a fetch stub answering the BigDataCloud reverse-geocode endpoint:
 *   1. permission GRANTED (Toronto) — the app must reverse-geocode, persist the
 *      detected location, route alerts via the detected country code (ECCC),
 *      and default to metric units (Canada is not a Fahrenheit country).
 *   2. permission DENIED — the app must fall back to the default location
 *      (Chicago/NWS) without persisting anything.
 *   3. permission GRANTED (Chicago) — US units (Fahrenheit) are kept.
 *
 * Run: node tests/geolocation_boot_test.mjs
 */

import assert from 'node:assert/strict';
import { readFileSync, unlinkSync } from 'node:fs';
import vm from 'node:vm';
import { buildBundle } from '../tools/build_bundle.mjs';

// ---- Build the bundle and extract the app script ----
const { outAbs } = buildBundle({ out: 'tests/.tmp_geo_bundle.html' });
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

const documentStub = {
  getElementById: () => deepStub(),
  createElement: () => deepStub(),
  querySelector: () => deepStub(),
  querySelectorAll: () => deepStub(),
  addEventListener: () => {},
  documentElement: { dataset: {} },
};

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
const reverseFixtures = {
  '43.65333': JSON.parse(
    readFileSync(new URL('./fixtures/reverse_geocode_toronto.json', import.meta.url), 'utf8')),
  '41.85003': JSON.parse(
    readFileSync(new URL('./fixtures/reverse_geocode_chicago.json', import.meta.url), 'utf8')),
};

function makeFetchStub(fetchCalls) {
  return async (url) => {
    const u = String(url);
    fetchCalls.push(u);
    if (u.includes('api.nasa.gov')) {
      return { ok: true, status: 200, json: async () => insightFixture };
    }
    if (u.includes('overpass')) {
      return { ok: true, status: 200, json: async () => overpassFixture };
    }
    if (u.includes('gibs.earthdata.nasa.gov')) {
      return { ok: true }; // HEAD frame probes — clouds are enabled by default
    }
    if (u.includes('bigdatacloud.net')) {
      const lat = new URL(u).searchParams.get('latitude');
      const fixture = reverseFixtures[lat];
      if (!fixture) throw new Error(`no reverse-geocode fixture for latitude ${lat}`);
      return { ok: true, status: 200, json: async () => fixture };
    }
    for (const [host, fixture] of Object.entries(extrasFixtures)) {
      if (u.includes(host)) return { ok: true, status: 200, json: async () => fixture };
    }
    if (u.includes('api.open-meteo.com')) {
      return { ok: true, status: 200, json: async () => forecastFixture };
    }
    if (u.includes('api.weather.gov') || u.includes('api.weather.gc.ca')) {
      return { ok: true, status: 200, json: async () => ({ features: [] }) };
    }
    if (u.includes('rainviewer')) {
      return { ok: true, status: 200, json: async () => ({
        host: 'https://tilecache.rainviewer.com',
        radar: { past: [{ path: '/v2/radar/000', time: 1 }] },
      }) };
    }
    throw new Error(`unexpected fetch in geo boot test: ${u}`);
  };
}

/**
 * Run the bundle in a fresh vm.
 * @param {{geolocation?: object}} opts navigator.geolocation stub (omit → unsupported)
 */
async function runBoot(opts) {
  const fetchCalls = [];
  const savedSettings = [];
  const sandbox = {
    console,
    document: documentStub,
    window: {},
    localStorage: {
      getItem: () => null, // first visit — no saved settings
      // Only record the settings key — the river-name cache also writes here.
      setItem: (k, v) => { if (k === 'fairweather.settings') savedSettings.push(JSON.parse(v)); },
      removeItem: () => {},
    },
    L: deepStub(),
    fetch: makeFetchStub(fetchCalls),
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
  };
  if (opts.geolocation) sandbox.navigator = { geolocation: opts.geolocation };
  vm.createContext(sandbox);
  vm.runInContext(appScript, sandbox, { filename: 'fairweather-bundle.js' });
  await new Promise((r) => setTimeout(r, 150));
  return { fetchCalls, savedSettings };
}

// ---- Scenario 1: permission granted (Toronto) ----
{
  const { fetchCalls, savedSettings } = await runBoot({
    geolocation: {
      getCurrentPosition: (success) => success({
        coords: { latitude: 43.65333, longitude: -79.38389 },
      }),
    },
  });

  assert.ok(
    fetchCalls.some((u) => u.includes('bigdatacloud.net/data/reverse-geocode-client')),
    'first run should reverse-geocode the browser position',
  );
  assert.ok(
    fetchCalls.some((u) => u.includes('api.open-meteo.com/v1/forecast') && u.includes('latitude=43.65333')),
    'forecast should be fetched for the DETECTED location, not the default',
  );
  assert.ok(
    fetchCalls.some((u) => u.includes('api.weather.gc.ca')),
    'detected countryCode CA should route alerts to ECCC',
  );
  assert.ok(
    !fetchCalls.some((u) => u.includes('api.weather.gov')),
    'detected CA location must NOT hit the NWS provider',
  );
  assert.equal(savedSettings.length, 1, 'detected location should be persisted');
  assert.equal(savedSettings[0].locations[0].name, 'Toronto');
  assert.equal(savedSettings[0].locations[0].countryCode, 'CA');
  assert.equal(savedSettings[0].units, 'metric',
    'Canada is not a Fahrenheit country — units should default to Celsius');
  console.log('scenario 1 (granted, CA): detected Toronto, routed to ECCC, metric units, persisted — PASS');
}

// ---- Scenario 2: permission denied ----
{
  const { fetchCalls, savedSettings } = await runBoot({
    geolocation: {
      getCurrentPosition: (_success, error) => error({ code: 1, message: 'denied' }),
    },
  });

  assert.ok(
    !fetchCalls.some((u) => u.includes('bigdatacloud.net')),
    'denied permission must not trigger reverse geocoding',
  );
  assert.ok(
    fetchCalls.some((u) => u.includes('api.open-meteo.com/v1/forecast') && u.includes('latitude=41.85003')),
    'denied permission should fall back to the default location (Chicago)',
  );
  assert.ok(
    fetchCalls.some((u) => u.includes('api.weather.gov')),
    'fallback Chicago should route alerts to NWS',
  );
  assert.equal(savedSettings.length, 0, 'denied permission must not persist settings');
  console.log('scenario 2 (denied): fell back to Chicago/NWS, nothing persisted — PASS');
}

// ---- Scenario 3: permission granted in a Fahrenheit country (US) ----
{
  const { fetchCalls, savedSettings } = await runBoot({
    geolocation: {
      getCurrentPosition: (success) => success({
        coords: { latitude: 41.85003, longitude: -87.65005 },
      }),
    },
  });

  assert.ok(
    fetchCalls.some((u) => u.includes('api.weather.gov')),
    'detected US location should route alerts to NWS',
  );
  assert.equal(savedSettings.length, 1, 'detected location should be persisted');
  assert.equal(savedSettings[0].locations[0].countryCode, 'US');
  assert.equal(savedSettings[0].units, 'us',
    'the US is a Fahrenheit country — units should default to Fahrenheit');
  console.log('scenario 3 (granted, US): detected Chicago, routed to NWS, US units, persisted — PASS');
}

console.log('\nGEOLOCATION BOOT TEST PASS');
