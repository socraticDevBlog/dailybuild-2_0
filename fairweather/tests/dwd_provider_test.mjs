/**
 * DWD alert provider tests — run with: node --test tests/dwd_provider_test.mjs
 *
 * Fixture: tests/fixtures/dwd_alerts_sample.json
 *   Captured 2026-12-20 (UTC) from the LIVE DWD GeoServer WFS:
 *     https://maps.dwd.de/geoserver/wfs?service=WFS&version=2.0.0&request=GetFeature
 *       &typeNames=dwd:Autowarn_Analyse&outputFormat=application/json
 *       &srsName=EPSG:4326&bbox=47,5,55,16,EPSG:4326&count=10
 *   The Analyse layer returned 10 features (all Polygon, all NowCast "Gewitter"),
 *   so no fallback to a wider bbox or the Vorhersage layer was needed.
 *   NOTE: every captured feature had EXPIRES in the past relative to capture
 *   time (the Analyse layer serves short-lived nowcast analyses), so tests use
 *   a FIXED `now` of 2026-12-19T17:32:00Z under which three features
 *   (EXPIRES 17:35 / 17:50 / 18:05) are still valid.
 *   DWD WFS 2.0 with srsName=EPSG:4326 returns coordinates in [lat, lon] order;
 *   the parser must swap them to [lon, lat].
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { parseDwdAlerts, DwdAlertProvider } from '../js/services/alerts/dwdProvider.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, 'fixtures', 'dwd_alerts_sample.json'), 'utf8'));

// Fixed reference time: three fixture features (EXPIRES 17:35, 17:50, 18:05 on
// 2026-12-19) are still valid; the other seven are expired.
const FIXED_NOW = new Date('2026-12-19T17:32:00Z');
// Verified interior point (lon 5.207238, lat 52.640212) of fixture feature
// ID_ALERT 1797702609996.1 (EXPIRES 2026-12-19T17:50:00Z).
const INNER_LAT = 52.640212;
const INNER_LON = 5.207238;

const VALID_SEVERITIES = ['Extreme', 'Severe', 'Moderate', 'Minor'];

/** Collect every coordinate pair of a GeoJSON geometry's coordinates. */
function eachPair(coords, fn) {
  if (typeof coords[0] === 'number') fn(coords);
  else coords.forEach((c) => eachPair(c, fn));
}

/** Synthetic DWD feature (properties + [lat,lon]-order geometry) around a point. */
function synthFeature({ idAlert = 'synth.1', expires, severity = 'Severe', geometry }) {
  const ring = (lat, lon, d = 1) => ([
    [lat - d, lon - d], [lat - d, lon + d], [lat + d, lon + d],
    [lat + d, lon - d], [lat - d, lon - d],
  ]);
  return {
    type: 'Feature',
    geometry: geometry ?? { type: 'Polygon', coordinates: [ring(INNER_LAT, INNER_LON)] },
    properties: {
      ID: 1,
      ID_ALERT: idAlert,
      EVENT: '31',
      SEVERITY: severity,
      EC_GROUP: 'Gewitter',
      ONSET: '2026-12-19T17:00:00Z',
      EXPIRES: expires,
      SENDERNAME: 'propNC',
      HEADLINE: 'NowCastMIX',
    },
  };
}

test('provider metadata', () => {
  const p = new DwdAlertProvider();
  assert.equal(p.id, 'dwd');
  assert.equal(p.label, 'Deutscher Wetterdienst (DWD)');
  assert.deepEqual(p.countryCodes, ['DE']);
});

test('parses fixture alerts containing the point', () => {
  const alerts = parseDwdAlerts(fixture, INNER_LAT, INNER_LON, FIXED_NOW);
  assert.ok(Array.isArray(alerts));
  assert.ok(alerts.length >= 1, 'expected at least one alert at the interior point');
  for (const a of alerts) {
    assert.equal(a.providerId, 'dwd');
    assert.ok(a.id.startsWith('dwd-'), `id ${a.id} should start with 'dwd-'`);
    assert.ok(VALID_SEVERITIES.includes(a.severity), `severity ${a.severity}`);
    assert.equal(a.senderName, 'Deutscher Wetterdienst (DWD)');
    assert.equal(a.source, 'DWD GeoServer (Autowarn_Analyse)');
    assert.ok(a.event.length > 0);
    assert.ok(a.headline.length > 0);
    assert.ok(a.expires === null || !Number.isNaN(new Date(a.expires).getTime()));
    assert.ok(a.geometry && ['Polygon', 'MultiPolygon'].includes(a.geometry.type));
  }
  // The interior point lies in feature 1797702609996.1 (EXPIRES 17:50).
  assert.ok(alerts.some((a) => a.id === 'dwd-1797702609996.1'));
});

test('swaps geometry coordinates from [lat,lon] to [lon,lat]', () => {
  // Raw fixture is [lat, lon]: first pair's first element is a latitude (~50-53).
  const rawFirst = fixture.features[0].geometry.coordinates[0][0];
  assert.ok(rawFirst[0] > 47 && rawFirst[0] < 55, 'raw fixture col0 should be latitude');
  assert.ok(rawFirst[1] > 4 && rawFirst[1] < 16, 'raw fixture col1 should be longitude');

  const alerts = parseDwdAlerts(fixture, INNER_LAT, INNER_LON, FIXED_NOW);
  assert.ok(alerts.length >= 1);
  for (const a of alerts) {
    eachPair(a.geometry.coordinates, ([lon, lat]) => {
      // Fixture bbox was 47,5,55,16 (lat,lon); actual coords span lat 50.8-52.8,
      // lon 4.9-12.4. If pairs were NOT swapped, "lon" would be ~51 (out of range).
      assert.ok(lon >= 4 && lon <= 16, `lon ${lon} out of expected range`);
      assert.ok(lat >= 47 && lat <= 55, `lat ${lat} out of expected range`);
    });
  }
});

test('filters expired alerts', () => {
  // All fixture EXPIRES are before 2026-12-20, so nothing survives that `now`.
  const afterAll = parseDwdAlerts(fixture, INNER_LAT, INNER_LON, new Date('2026-12-20T00:00:00Z'));
  assert.deepEqual(afterAll, []);

  // Synthetic: past EXPIRES is skipped, future EXPIRES is kept.
  const past = synthFeature({ idAlert: 'past.1', expires: '2026-12-19T17:00:00Z' });
  const future = synthFeature({ idAlert: 'future.1', expires: '2026-12-19T18:00:00Z' });
  const data = { type: 'FeatureCollection', features: [past, future] };
  const alerts = parseDwdAlerts(data, INNER_LAT, INNER_LON, FIXED_NOW);
  assert.deepEqual(alerts.map((a) => a.id), ['dwd-future.1']);
});

test('point outside all polygons yields []', () => {
  const alerts = parseDwdAlerts(fixture, 40, -70, FIXED_NOW);
  assert.deepEqual(alerts, []);
});

test('empty or missing features array yields []', () => {
  assert.deepEqual(parseDwdAlerts({ type: 'FeatureCollection', features: [] }, INNER_LAT, INNER_LON, FIXED_NOW), []);
  assert.deepEqual(parseDwdAlerts({}, INNER_LAT, INNER_LON, FIXED_NOW), []);
});

test('unrecognized severity maps to Unknown', () => {
  const f = synthFeature({ idAlert: 'sev.1', expires: '2026-12-19T18:00:00Z', severity: 'Bogus' });
  const alerts = parseDwdAlerts({ type: 'FeatureCollection', features: [f] }, INNER_LAT, INNER_LON, FIXED_NOW);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].severity, 'Unknown');
});

test('MultiPolygon geometry is swapped and matched per polygon', () => {
  const ring = (lat, lon, d = 1) => ([
    [lat - d, lon - d], [lat - d, lon + d], [lat + d, lon + d],
    [lat + d, lon - d], [lat - d, lon - d],
  ]);
  // [lat,lon]-order MultiPolygon: first polygon far away, second around the point.
  const geometry = {
    type: 'MultiPolygon',
    coordinates: [
      [ring(40, -70)],
      [ring(INNER_LAT, INNER_LON)],
    ],
  };
  const f = synthFeature({ idAlert: 'multi.1', expires: '2026-12-19T18:00:00Z', geometry });
  const alerts = parseDwdAlerts({ type: 'FeatureCollection', features: [f] }, INNER_LAT, INNER_LON, FIXED_NOW);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].geometry.type, 'MultiPolygon');
  eachPair(alerts[0].geometry.coordinates, ([lon, lat]) => {
    assert.ok(lon >= -72 && lon <= 72 && lat >= 38 && lat <= 54, 'swapped pair sanity');
  });
  // First polygon (around 40,-70) must now read [lon,lat] = [-71..-69, 39..41].
  const firstPolyFirstPair = alerts[0].geometry.coordinates[0][0][0];
  assert.ok(firstPolyFirstPair[0] < 0 && firstPolyFirstPair[1] > 0, 'pair swapped to [lon,lat]');

  // A point inside only the far-away polygon matches via that polygon.
  const far = parseDwdAlerts({ type: 'FeatureCollection', features: [f] }, 40, -70, FIXED_NOW);
  assert.equal(far.length, 1);
});

test('missing EXPIRES does not expire the alert; fallbacks apply', () => {
  const f = synthFeature({ idAlert: 'noexp.1', expires: undefined });
  delete f.properties.EXPIRES;
  delete f.properties.EC_GROUP;
  delete f.properties.HEADLINE;
  const alerts = parseDwdAlerts({ type: 'FeatureCollection', features: [f] }, INNER_LAT, INNER_LON, FIXED_NOW);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].expires, null);
  assert.equal(alerts[0].event, 'Weather alert');
  assert.equal(alerts[0].headline, 'Weather alert');
});
