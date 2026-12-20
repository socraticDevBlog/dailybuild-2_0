/**
 * Security regression tests — XSS vectors from the PR #40 review.
 *
 * Runs the real UI modules against a minimal fake DOM/Leaflet/fetch and
 * feeds them malicious external data:
 *   1. location marker popup — malicious HTML in displayName must arrive as a
 *      DOM element with textContent, never as an HTML string;
 *   2. hazard popups — javascript: URLs must not produce links, https URLs
 *      must keep rel="noopener", malicious titles must be HTML-escaped;
 *   3. aurora popups — external values coerced to numbers, DOM + textContent;
 *   4. error notes (Mars/flood/air-quality) — payloads via textContent only,
 *      never innerHTML.
 *
 * Run: node --test tests/security_test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

const PAYLOAD = '<img src=x onerror=alert(1)>';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Minimal fake DOM (records innerHTML assignments for assertions) ----
class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.className = '';
    this.textContent = '';
    this.value = '';
    this._innerHTMLSets = [];
    this.listeners = {};
  }
  set innerHTML(v) { this._innerHTMLSets.push(String(v)); this.children = []; }
  get innerHTML() { return this._innerHTMLSets[this._innerHTMLSets.length - 1] ?? ''; }
  appendChild(c) { this.children.push(c); return c; }
  append(...cs) { this.children.push(...cs); }
  addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
  fire(t, event) { for (const fn of this.listeners[t] ?? []) fn(event); }
  querySelector() { return new FakeElement('div'); }
  querySelectorAll() { return Array.from({ length: 5 }, () => new FakeElement('td')); }
}

const elements = new Map();
globalThis.document = {
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, new FakeElement('div'));
    return elements.get(id);
  },
  createElement: (tag) => new FakeElement(tag),
  querySelector: () => new FakeElement('div'),
  querySelectorAll: () => Array.from({ length: 5 }, () => new FakeElement('td')),
  addEventListener: () => {},
  documentElement: { dataset: {} },
};

// ---- Fake Leaflet (records popup content) ----
const recorded = { markerPopups: [], circlePopups: [] };
function fakeLayer(extra = {}) {
  return { addTo() { return this; }, setZIndex() {}, ...extra };
}
globalThis.L = {
  map: () => ({ setView() {}, removeLayer() {}, addLayer() {}, invalidateSize() {} }),
  tileLayer: () => fakeLayer(),
  layerGroup: () => fakeLayer({ clearLayers() {} }),
  marker: () => {
    const m = fakeLayer({
      bindPopup(content) { recorded.markerPopups.push(content); return m; },
    });
    return m;
  },
  circleMarker: () => {
    const m = fakeLayer({
      bindPopup(content) { recorded.circlePopups.push(content); return m; },
    });
    return m;
  },
  geoJSON: () => fakeLayer(),
};

// ---- Fetch stub serving malicious external data ----
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('gibs.earthdata.nasa.gov')) return { ok: true }; // HEAD frame probes
  if (u.includes('eonet.gsfc.nasa.gov')) {
    return { ok: true, json: async () => ({
      events: [
        { id: 'E1', title: PAYLOAD, categories: [{ id: 'wildfires', title: 'Wildfires' }],
          geometry: [{ date: '2026-12-20T00:00:00Z', type: 'Point', coordinates: [-93.9, 29.7] }],
          link: 'javascript:alert(1)' },
        { id: 'E2', title: 'Good event', categories: [],
          geometry: [{ date: '2026-12-20T00:00:00Z', type: 'Point', coordinates: [-93.9, 29.7] }],
          link: 'https://example.com/event' },
      ],
    }) };
  }
  if (u.includes('earthquake.usgs.gov')) {
    return { ok: true, json: async () => ({ features: [] }) };
  }
  if (u.includes('services.swpc.noaa.gov')) {
    return { ok: true, json: async () => ({
      'Observation Time': '2026-12-20T22:00:00Z',
      'Forecast Time': '2026-12-20T23:00:00Z',
      // String value proves render-time coercion; near Chicago so it passes the filter.
      coordinates: [[-87.65, 41.85, '15']],
    }) };
  }
  throw new Error(`unexpected fetch in security test: ${u}`);
};

// Import the real modules only after the fakes are in place.
const map = await import('../js/ui/map.js');
const { renderMars } = await import('../js/ui/space.js');
const { renderFlood, renderAirQuality } = await import('../js/ui/extras.js');
const { mutedNote } = await import('../js/ui/dom.js');

const chicago = {
  latitude: 41.85, longitude: -87.65, countryCode: 'US',
  displayName: PAYLOAD, // malicious geocoding result
};

test('location marker popup uses a DOM element with textContent, not an HTML string', async () => {
  map.initMap();
  await map.focusLocation(chicago, {});
  assert.equal(recorded.markerPopups.length, 1);
  const content = recorded.markerPopups[0];
  assert.equal(typeof content, 'object', 'popup content must be an element, not a string');
  assert.equal(content.textContent, PAYLOAD, 'raw text preserved via textContent');
  assert.equal(content._innerHTMLSets.length, 0, 'innerHTML never used for the popup');
});

test('hazard popups reject javascript: URLs and escape malicious titles', async () => {
  elements.get('chk-hazards-layer').fire('change', { target: { checked: true } });
  await sleep(50); // refreshHazards is fire-and-forget from the event handler

  const bad = recorded.circlePopups.find((p) => typeof p === 'string' && p.includes('&lt;img'));
  assert.ok(bad, 'malicious-title popup rendered (escaped)');
  assert.ok(!bad.includes('javascript:'), 'javascript: URL must not appear');
  assert.ok(!bad.includes('<a href'), 'no link rendered for a dangerous URL');
  assert.ok(bad.includes('&lt;img src=x onerror=alert(1)&gt;'), 'title HTML-escaped');

  const good = recorded.circlePopups.find((p) => typeof p === 'string' && p.includes('Good event'));
  assert.ok(good, 'good-event popup rendered');
  assert.ok(good.includes('href="https://example.com/event"'), 'https link kept');
  assert.ok(good.includes('rel="noopener"'), 'noopener preserved');
});

test('aurora popup coerces external values and uses textContent', async () => {
  const select = elements.get('overlay-source');
  select.value = 'aurora';
  select.fire('change', { target: select });
  await sleep(50);

  const popup = recorded.circlePopups[recorded.circlePopups.length - 1];
  assert.equal(typeof popup, 'object', 'aurora popup must be an element, not a string');
  assert.equal(popup.textContent, 'Aurora probability: 15%', 'string value coerced to number');
  assert.equal(popup._innerHTMLSets.length, 0, 'innerHTML never used');
});

test('error notes render payloads via textContent, never innerHTML', () => {
  renderMars(null, 'metric', PAYLOAD);
  const marsContent = elements.get('mars-content');
  assert.ok(!marsContent._innerHTMLSets.some((h) => h.includes('onerror')),
    'Mars error must not pass through innerHTML');
  assert.ok(marsContent.children.some((c) => c.textContent.includes(PAYLOAD)),
    'Mars error text present via textContent');

  renderFlood(null, 'metric', PAYLOAD);
  const floodContent = elements.get('flood-content');
  assert.ok(!floodContent._innerHTMLSets.some((h) => h.includes('onerror')),
    'flood error must not pass through innerHTML');
  assert.ok(floodContent.children.some((c) => c.textContent.includes(PAYLOAD)));

  renderAirQuality(null, 'metric', PAYLOAD);
  const aqNote = elements.get('aq-note');
  assert.ok(aqNote.textContent.includes(PAYLOAD), 'air-quality error via textContent');
  assert.equal(aqNote._innerHTMLSets.length, 0);
});

test('mutedNote sets text via textContent only', () => {
  const p = mutedNote(PAYLOAD);
  assert.equal(p.textContent, PAYLOAD);
  assert.equal(p.className, 'muted');
  assert.equal(p._innerHTMLSets.length, 0, 'innerHTML never used');
});
