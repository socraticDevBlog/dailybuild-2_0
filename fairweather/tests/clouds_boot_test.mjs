/**
 * Boot test for the animated infrared cloud overlay (NASA GIBS), enabled by
 * default. The map loops the latest 3 frames (oldest → newest) so cloud
 * movement is visible.
 *
 * Executes the bundled app in a Node vm with a fetch stub answering GIBS
 * frame probes (first two candidate frames simulated missing). Asserts:
 *   1. boot — clouds load automatically (GOES-East for default Chicago,
 *      3 frame layers at z 1 under radar z 3, oldest frame visible,
 *      animation timer registered, loop attribution shown);
 *   2. animation ticks — frames cycle oldest → middle → newest → wrap;
 *   3. unchecking the checkbox — timer cleared, layers removed, no new probes;
 *   4. re-checking — probes again, 3 fresh layers + a new timer.
 *
 * Run: node tests/clouds_boot_test.mjs
 */

import assert from 'node:assert/strict';
import { readFileSync, unlinkSync } from 'node:fs';
import vm from 'node:vm';
import { buildBundle } from '../tools/build_bundle.mjs';
import { CLOUD_FRAME_MS } from '../js/ui/map.js';
import { CLOUD_OPACITY, CLOUD_FRAME_COUNT } from '../js/services/satellite.js';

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

// Real element stubs for the clouds checkbox and attribution line.
const cloudsCheckbox = {
  listeners: [],
  addEventListener(type, fn) { if (type === 'change') this.listeners.push(fn); },
};
const cloudsAttribution = { textContent: '' };

const documentStub = {
  getElementById: (id) => {
    if (id === 'chk-clouds-layer') return cloudsCheckbox;
    if (id === 'clouds-attribution') return cloudsAttribution;
    return deepStub();
  },
  createElement: () => deepStub(),
  querySelector: () => deepStub(),
  querySelectorAll: () => deepStub(),
  addEventListener: () => {},
  documentElement: { dataset: {} },
};

// Track Leaflet tile layers: URL template + zIndex/opacity calls.
const tileLayers = [];
const L = new Proxy(function () {}, {
  get(_t, prop) {
    if (prop === 'tileLayer') {
      return (url, opts) => {
        const layer = {
          url, opts, zIndex: null, opacity: opts?.opacity,
          addTo() { return layer; },
          setZIndex(z) { layer.zIndex = z; },
          setOpacity(o) { layer.opacity = o; },
        };
        tileLayers.push(layer);
        return layer;
      };
    }
    return deepStub();
  },
});

// Capture interval registrations so the animation loop can be ticked by hand.
const intervals = [];
const clearedIntervals = [];

const fetchCalls = [];
let gibsProbes = 0;
const forecastFixture = JSON.parse(
  readFileSync(new URL('./fixtures/openmeteo_toronto.json', import.meta.url), 'utf8'));
const extrasFixtures = {
  'air-quality-api.open-meteo.com': JSON.parse(
    readFileSync(new URL('./fixtures/openmeteo_airquality_berlin.json', import.meta.url), 'utf8')),
  'marine-api.open-meteo.com': JSON.parse(
    readFileSync(new URL('./fixtures/openmeteo_marine_baltic.json', import.meta.url), 'utf8')),
};
const insightFixture = JSON.parse(
  readFileSync(new URL('./fixtures/nasa_insight_mars.json', import.meta.url), 'utf8'));
const fetchStub = async (url, opts) => {
  const u = String(url);
  fetchCalls.push({ url: u, method: opts?.method ?? 'GET' });
  if (u.includes('api.nasa.gov')) {
    return { ok: true, status: 200, json: async () => insightFixture };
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
  setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
  clearInterval: (id) => { clearedIntervals.push(id); },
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

const gibsCount = () => fetchCalls.filter((c) => c.url.includes('gibs.earthdata.nasa.gov')).length;

// ---- Boot: clouds ON by default → GIBS probes during the first refresh ----
// maxSlotsBack (6) + CLOUD_FRAME_COUNT (3) candidate slots probed in parallel.
assert.equal(gibsCount(), 9, 'clouds enabled by default: all candidate slots probed in parallel (2 missing frames simulated)');
const gibsCalls = fetchCalls.filter((c) => c.url.includes('gibs.earthdata.nasa.gov'));
assert.ok(
  gibsCalls.every((c) => c.method === 'HEAD' && c.url.endsWith('/0/0/0.png')),
  'probing uses HEAD on the z0 tile',
);
assert.ok(
  gibsCalls.some((c) => c.url.includes('GOES-East_ABI_Band13_Clean_Infrared')),
  'default location (Chicago) should pick GOES-East',
);
assert.equal(cloudsCheckbox.listeners.length, 1, 'clouds checkbox is wired');

const cloudLayers = tileLayers.filter((l) => l.url.includes('Clean_Infrared'));
assert.equal(cloudLayers.length, CLOUD_FRAME_COUNT, 'three cloud frame layers created at boot');

// Frame timestamps: distinct, 10 min apart, layers ordered oldest → newest.
const frameTimes = cloudLayers.map((l) => l.url.match(/\/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z)\//)?.[1]);
assert.ok(frameTimes.every(Boolean), 'every layer URL carries a frame timestamp');
assert.equal(new Set(frameTimes).size, CLOUD_FRAME_COUNT, 'distinct frames');
assert.deepEqual([...frameTimes].sort(), frameTimes, 'layers ordered oldest → newest');
for (let i = 1; i < frameTimes.length; i++) {
  assert.equal(new Date(frameTimes[i]) - new Date(frameTimes[i - 1]), 10 * 60000, '10-min frame cadence');
}
for (const l of cloudLayers) {
  assert.ok(l.url.includes('/{z}/{y}/{x}.png'), 'WMTS placeholder order');
  assert.equal(l.opts.maxNativeZoom, 6);
  assert.equal(l.zIndex, 1, 'clouds stack below radar (z 3)');
}

// Oldest frame visible initially, the rest hidden at opacity 0 (preloaded).
assert.deepEqual(cloudLayers.map((l) => l.opacity), [CLOUD_OPACITY, 0, 0],
  'oldest frame shown first, others hidden');
assert.match(cloudsAttribution.textContent,
  /Clouds: NASA GIBS GOES-East infrared • loop \d{2}:\d{2}–\d{2}:\d{2} UTC/,
  'attribution describes the loop range');

const radarLayer = tileLayers.find((l) => !l.url.includes('Clean_Infrared') && l.zIndex !== null);
assert.ok(radarLayer, 'radar layer should exist');
assert.equal(radarLayer.zIndex, 3, 'radar stacks above clouds and overlays');

// ---- Animation: ticks cycle oldest → middle → newest → wrap ----
const cloudTimer = intervals.find((i) => i.ms === CLOUD_FRAME_MS);
assert.ok(cloudTimer, 'cloud animation timer registered');
const opacities = () => cloudLayers.map((l) => l.opacity);
cloudTimer.fn();
assert.deepEqual(opacities(), [0, CLOUD_OPACITY, 0], 'tick 1 → middle frame visible');
cloudTimer.fn();
assert.deepEqual(opacities(), [0, 0, CLOUD_OPACITY], 'tick 2 → newest frame visible');
cloudTimer.fn();
assert.deepEqual(opacities(), [CLOUD_OPACITY, 0, 0], 'tick 3 → wraps back to oldest');

// ---- Simulate unchecking → timer cleared, layers removed, no new probes ----
const probesBefore = gibsCount();
const cloudTimerId = intervals.indexOf(cloudTimer) + 1;
for (const fn of cloudsCheckbox.listeners) fn({ target: { checked: false } });
await new Promise((r) => setTimeout(r, 150));
assert.equal(gibsCount(), probesBefore, 'disabling clouds must not probe GIBS again');
assert.ok(clearedIntervals.includes(cloudTimerId), 'animation timer cleared on disable');
assert.equal(cloudsAttribution.textContent, '', 'attribution cleared on disable');

// ---- Simulate re-checking → probes again, layers + timer recreated ----
for (const fn of cloudsCheckbox.listeners) fn({ target: { checked: true } });
await new Promise((r) => setTimeout(r, 150));
assert.equal(gibsCount(), probesBefore + 9, 're-enabling clouds probes GIBS again');
assert.equal(
  tileLayers.filter((l) => l.url.includes('Clean_Infrared')).length,
  2 * CLOUD_FRAME_COUNT,
  'three fresh frame layers created on re-enable',
);
assert.equal(
  intervals.filter((i) => i.ms === CLOUD_FRAME_MS).length,
  2,
  'a new animation timer started on re-enable',
);

console.log('clouds boot test: 3-frame loop ON by default (GOES-East, z 1 under radar z 3); ticks cycle oldest→newest; off → timer cleared, no probes; on → re-probes — PASS');
console.log('\nCLOUDS BOOT TEST PASS');
