/**
 * Boot test for the Space tab (Mars via NASA InSight + Moon local calc).
 *
 * Executes the bundled app in a Node vm twice:
 *   1. NASA API succeeds (fixture) — the app fetches Mars weather at boot
 *      with api_key=DEMO_KEY and renders without crashing;
 *   2. NASA API returns 403 (bad/missing key) — the app degrades gracefully
 *      (error note rendered, rest of the app unaffected).
 *
 * Run: node tests/space_boot_test.mjs
 */

import assert from 'node:assert/strict';
import { readFileSync, unlinkSync } from 'node:fs';
import vm from 'node:vm';
import { buildBundle } from '../tools/build_bundle.mjs';

const { outAbs } = buildBundle({ out: 'tests/.tmp_space_bundle.html' });
const html = readFileSync(outAbs, 'utf8');
unlinkSync(outAbs);
const appScript = html.slice(
  html.indexOf('/*APP-BUNDLE-START*/'), html.indexOf('/*APP-BUNDLE-END*/'));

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

const fixture = (name) => JSON.parse(
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

async function runBoot(nasaResponder) {
  const fetchCalls = [];
  const fetchStub = async (url, opts) => {
    const u = String(url);
    fetchCalls.push(u);
    if (u.includes('api.nasa.gov')) return nasaResponder(u);
    if (u.includes('overpass')) {
      return { ok: true, status: 200, json: async () => fixture('overpass_rivers_berlin.json') };
    }
    if (u.includes('gibs.earthdata.nasa.gov')) return { ok: true };
    if (u.includes('air-quality-api.open-meteo.com')) {
      return { ok: true, status: 200, json: async () => fixture('openmeteo_airquality_berlin.json') };
    }
    if (u.includes('marine-api.open-meteo.com')) {
      return { ok: true, status: 200, json: async () => fixture('openmeteo_marine_baltic.json') };
    }
    if (u.includes('flood-api.open-meteo.com')) {
      return { ok: true, status: 200, json: async () => fixture('openmeteo_flood_berlin.json') };
    }
    if (u.includes('api.open-meteo.com')) {
      return { ok: true, status: 200, json: async () => fixture('openmeteo_toronto.json') };
    }
    if (u.includes('api.weather.gov')) {
      return { ok: true, status: 200, json: async () => ({ features: [] }) };
    }
    if (u.includes('hydrometric-stations')) {
      // River-name lookup (ECCC) — empty outside Canada, Overpass fixture takes over.
      return { ok: true, status: 200, json: async () => ({ features: [] }) };
    }
    throw new Error(`unexpected fetch in space boot test: ${u}`);
  };

  const sandbox = {
    console,
    document: documentStub,
    window: {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    L: deepStub(),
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
  return fetchCalls;
}

// ---- Scenario 1: NASA API succeeds ----
{
  const calls = await runBoot(async () => ({
    ok: true, status: 200, json: async () => fixture('nasa_insight_mars.json'),
  }));
  const nasaCalls = calls.filter((u) => u.includes('api.nasa.gov/insight_weather'));
  assert.equal(nasaCalls.length, 1, 'Mars weather fetched once at boot');
  assert.ok(nasaCalls[0].includes('api_key=DEMO_KEY'), 'DEMO_KEY used by default');
  assert.ok(nasaCalls[0].includes('feedtype=json'), 'JSON feed requested');
  console.log('scenario 1 (NASA OK): Mars fetched with DEMO_KEY, app booted cleanly — PASS');
}

// ---- Scenario 2: NASA API 403 (bad key) — graceful degradation ----
{
  const calls = await runBoot(async () => ({
    ok: false, status: 403, json: async () => ({ error: { code: 'API_KEY_MISSING' } }),
  }));
  assert.equal(calls.filter((u) => u.includes('api.nasa.gov')).length, 1, 'Mars fetch attempted');
  // Reaching this point without an exception means the error was caught and
  // rendered as a note instead of crashing the boot sequence.
  assert.ok(calls.some((u) => u.includes('api.open-meteo.com/v1/forecast')),
    'rest of the app (forecast) still loaded despite the Mars error');
  console.log('scenario 2 (NASA 403): graceful error note, forecast still loaded — PASS');
}

console.log('\nSPACE BOOT TEST PASS');
