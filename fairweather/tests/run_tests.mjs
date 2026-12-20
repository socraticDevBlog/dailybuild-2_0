/**
 * Test suite — run with: node --test tests/
 *
 * Covers: ported core logic (units, WMO codes, moon, narratives, geo),
 * provider registry routing, and the NWS/ECCC/Open-Meteo parsers against
 * live-captured fixtures in tests/fixtures/.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  celsiusToFahrenheit, kmhToMph, hpaToInHg, calculateDewPointC,
  compassDirection, formatTemp, formatPressure, UnitSystem,
  prefersFahrenheit, defaultUnitsForCountry,
} from '../js/core/units.js';
import { weatherCodeDescription, weatherCodeCategory, WeatherCategory } from '../js/core/weatherCodes.js';
import { calculateMoonInfo } from '../js/core/moon.js';
import { buildDayPlainForecast } from '../js/core/narrative.js';
import { pointInRing, pointInGeometry, bboxAround } from '../js/core/geo.js';
import { parseForecast, makeLocation } from '../js/services/openMeteo.js';
import { parseNwsAlerts } from '../js/services/alerts/nwsProvider.js';
import { parseEcccAlerts } from '../js/services/alerts/ecccProvider.js';
import { alertProviderFor } from '../js/services/alerts/registry.js';
import { radarProviderFor } from '../js/services/radar/registry.js';
import { defaultSettings, MAX_FAVORITE_LOCATIONS } from '../js/state.js';
import { parseReverseGeocode, detectCurrentLocation } from '../js/services/geolocation.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf8'));

// ---------- Core: units (mirrors tests in fairweather/tests/test_fairweather.cpp) ----------

test('unit conversions', () => {
  assert.ok(Math.abs(celsiusToFahrenheit(0) - 32) < 0.01);
  assert.ok(Math.abs(celsiusToFahrenheit(100) - 212) < 0.01);
  assert.ok(Math.abs(kmhToMph(100) - 62.137) < 0.01);
  assert.equal(formatTemp(0, UnitSystem.US, 0), '32°F');
  assert.equal(formatTemp(0, UnitSystem.METRIC, 0), '0°C');
  assert.equal(formatPressure(1013.25, UnitSystem.US), '29.92 inHg');
  assert.equal(formatPressure(1013.25, UnitSystem.METRIC), '1013.3 hPa');
  assert.ok(calculateDewPointC(20, 50) < 20);
});

test('compass directions', () => {
  assert.equal(compassDirection(0), 'N');
  assert.equal(compassDirection(90), 'E');
  assert.equal(compassDirection(225), 'SW');
  assert.equal(compassDirection(359), 'N');
});

test('fahrenheit countries default to US units, everywhere else metric', () => {
  assert.equal(prefersFahrenheit('US'), true);
  assert.equal(prefersFahrenheit('pr'), true, 'case-insensitive');
  assert.equal(prefersFahrenheit('BS'), true, 'Bahamas');
  assert.equal(prefersFahrenheit('CA'), false);
  assert.equal(prefersFahrenheit('GB'), false);
  assert.equal(prefersFahrenheit(''), false);
  assert.equal(prefersFahrenheit(undefined), false);

  assert.equal(defaultUnitsForCountry('US'), UnitSystem.US);
  assert.equal(defaultUnitsForCountry('CA'), UnitSystem.METRIC);
  assert.equal(defaultUnitsForCountry('AU'), UnitSystem.METRIC);
  assert.equal(defaultUnitsForCountry('KE'), UnitSystem.METRIC);
  assert.equal(defaultUnitsForCountry(''), null, 'unknown country → keep existing default');
  assert.equal(defaultUnitsForCountry(undefined), null);
});

// ---------- Core: WMO codes ----------

test('weather codes', () => {
  assert.equal(weatherCodeDescription(0), 'Clear sky');
  assert.equal(weatherCodeDescription(63), 'Moderate rain');
  assert.equal(weatherCodeDescription(95), 'Thunderstorm');
  assert.equal(weatherCodeCategory(73), WeatherCategory.SNOW);
  assert.equal(weatherCodeDescription(999), 'Unknown conditions');
});

// ---------- Core: moon (same epochs as the native test) ----------

test('moon calculation', () => {
  const newMoon = calculateMoonInfo(new Date(Date.UTC(2000, 0, 6, 18, 14, 0)));
  assert.equal(newMoon.phaseName, 'New Moon');
  assert.ok(newMoon.illuminationPercent < 1.0);

  const fullMoon = calculateMoonInfo(new Date(Date.UTC(2000, 0, 6, 18, 14, 0) + 14.765 * 86400000));
  assert.equal(fullMoon.phaseName, 'Full Moon');
  assert.ok(fullMoon.illuminationPercent > 99.0);
});

// ---------- Core: plain-language narrative (same input as the native test) ----------

test('plain-language forecast thresholds', () => {
  const text = buildDayPlainForecast({
    date: new Date(2026, 11, 21),
    weatherCode: 61,
    tempMaxC: 10.0, tempMinC: 2.0,
    precipProbabilityMax: 75, precipitationSumMm: 6.0,
    windSpeedMaxKmh: 35.0, uvIndexMax: 2.0,
  }, UnitSystem.US, false);
  assert.match(text, /slight rain/);
  assert.match(text, /50°F/);
  assert.match(text, /75%/);
  assert.match(text, /Breezy/);
});

// ---------- Core: geospatial ----------

test('point-in-polygon (ported ray casting)', () => {
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  assert.equal(pointInRing({ x: 5, y: 5 }, square), true);
  assert.equal(pointInRing({ x: 15, y: 5 }, square), false);

  const polygon = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] };
  assert.equal(pointInGeometry(5, 5, polygon), true);
  assert.equal(pointInGeometry(15, 5, polygon), false);

  const withHole = {
    type: 'Polygon',
    coordinates: [
      [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
      [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
    ],
  };
  assert.equal(pointInGeometry(5, 5, withHole), false, 'point inside hole is excluded');
  assert.equal(pointInGeometry(2, 2, withHole), true);

  const multi = { type: 'MultiPolygon', coordinates: [polygon.coordinates, [[[20, 20], [30, 20], [30, 30], [20, 30], [20, 20]]]] };
  assert.equal(pointInGeometry(25, 25, multi), true);
});

test('bboxAround uses GeoJSON axis order [minLon, minLat, maxLon, maxLat]', () => {
  assert.deepEqual(bboxAround(43.65, -79.38, 2), [-81.38, 41.65, -77.38, 45.65]);
});

// ---------- Open-Meteo parser vs live fixture (Toronto) ----------

test('Open-Meteo forecast parser (live fixture)', () => {
  const loc = makeLocation({ name: 'Toronto', latitude: 43.65, longitude: -79.38, country_code: 'CA', admin1: 'Ontario', country: 'Canada', timezone: 'America/Toronto' });
  assert.equal(loc.countryCode, 'CA');
  assert.equal(loc.isCanada, true);
  assert.equal(loc.isUS, false);

  const snap = parseForecast(fixture('openmeteo_toronto.json'), loc);
  assert.equal(snap.current.valid, true);
  assert.equal(snap.daily.length, 7);
  assert.ok(snap.hourly.length > 0);
  assert.equal(snap.timezoneAbbrev.length > 0, true);
  assert.ok(Number.isFinite(snap.current.temperatureC));
});

test('geocoding fixture parses to Canadian location', () => {
  const data = fixture('geocoding_toronto.json');
  const loc = makeLocation(data.results[0]);
  assert.equal(loc.name, 'Toronto');
  assert.equal(loc.countryCode, 'CA');
});

// ---------- NWS parser ----------

test('NWS parser: empty live fixture (Chicago, no active alerts)', () => {
  assert.deepEqual(parseNwsAlerts(fixture('nws_alerts_chicago.json')), []);
});

test('NWS parser: normalizes alert properties', () => {
  const data = {
    features: [{
      geometry: { type: 'Polygon', coordinates: [[[-88, 41], [-87, 41], [-87, 42], [-88, 42], [-88, 41]]] },
      properties: {
        id: 'nws-123', event: 'Winter Storm Warning', severity: 'Severe',
        headline: 'Heavy snow expected', description: 'Snow accumulations of 15 cm.',
        instruction: 'Avoid travel.', areaDesc: 'Cook County', senderName: 'NWS Chicago',
        effective: '2026-12-20T00:00:00-06:00', expires: '2026-12-21T00:00:00-06:00',
      },
    }],
  };
  const alerts = parseNwsAlerts(data);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].event, 'Winter Storm Warning');
  assert.equal(alerts[0].severity, 'Severe');
  assert.equal(alerts[0].providerId, 'nws');
  assert.equal(alerts[0].geometry.type, 'Polygon');
});

// ---------- ECCC parser vs live fixture (Toronto bbox) ----------

test('ECCC parser: contains-point filtering against live fixture', () => {
  const data = fixture('eccc_alerts_toronto_bbox.json');
  assert.ok(data.features.length > 0, 'fixture should have features');

  // Pick a point inside the first feature's polygon (average of outer ring).
  const ring = data.features[0].geometry.coordinates[0];
  const lon = ring.reduce((s, c) => s + c[0], 0) / ring.length;
  const lat = ring.reduce((s, c) => s + c[1], 0) / ring.length;

  const inside = parseEcccAlerts(data, lat, lon, new Date('2026-12-20T12:00:00Z'));
  assert.ok(inside.length >= 1, 'point inside a polygon should match its alert');
  assert.equal(inside[0].providerId, 'eccc');
  assert.ok(inside[0].senderName.includes('Environment and Climate Change Canada'));

  const outside = parseEcccAlerts(data, 0, 0, new Date('2026-12-20T12:00:00Z'));
  assert.equal(outside.length, 0, 'point far away should match nothing');
});

test('ECCC parser: filters ended and expired alerts', () => {
  const base = {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] },
    properties: {
      alert_code: 'WSW', alert_type: 'warning', alert_name_en: 'winter storm warning',
      alert_text_en: 'Snow expected.', feature_name_en: 'Test Region', province: 'ON',
      publication_datetime: '2026-12-20T00:00:00Z',
      expiration_datetime: '2099-01-01T00:00:00Z',
      status_en: 'in effect',
    },
  };
  const now = new Date('2026-12-20T12:00:00Z');

  const active = parseEcccAlerts({ features: [base] }, 5, 5, now);
  assert.equal(active.length, 1);
  assert.equal(active[0].severity, 'Severe', 'warning maps to Severe');
  assert.equal(active[0].event, 'Winter storm warning');

  const ended = JSON.parse(JSON.stringify(base));
  ended.properties.status_en = 'ended';
  assert.equal(parseEcccAlerts({ features: [ended] }, 5, 5, now).length, 0);

  const expired = JSON.parse(JSON.stringify(base));
  expired.properties.expiration_datetime = '2020-01-01T00:00:00Z';
  assert.equal(parseEcccAlerts({ features: [expired] }, 5, 5, now).length, 0);

  const watch = JSON.parse(JSON.stringify(base));
  watch.properties.alert_type = 'watch';
  assert.equal(parseEcccAlerts({ features: [watch] }, 5, 5, now)[0].severity, 'Moderate');
});

// ---------- Regional provider routing (the core of this increment) ----------

test('alert registry routes country codes to regional providers', () => {
  assert.equal(alertProviderFor('US').id, 'nws');
  assert.equal(alertProviderFor('CA').id, 'eccc');
  assert.equal(alertProviderFor('ca').id, 'eccc', 'case-insensitive');
  assert.equal(alertProviderFor('AU').id, 'none', 'Australia not yet implemented');
  assert.equal(alertProviderFor('GB').id, 'none', 'UK not yet implemented');
  assert.equal(alertProviderFor('AQ').id, 'none', 'Antarctica has no alert service');
  assert.equal(alertProviderFor('').id, 'none');
  assert.equal(alertProviderFor(undefined).id, 'none');
});

test('radar registry routes country codes with global fallback', () => {
  assert.equal(radarProviderFor('US').id, 'iem-nexrad');
  assert.equal(radarProviderFor('CA').id, 'eccc-wms');
  assert.equal(radarProviderFor('AU').id, 'rainviewer', 'unsupported regions fall back to RainViewer');
  assert.equal(radarProviderFor('KE').id, 'rainviewer');
  assert.equal(radarProviderFor('AE').id, 'rainviewer');
  assert.equal(radarProviderFor('AQ').id, 'rainviewer', 'Antarctica gets global RainViewer fallback');
  assert.equal(radarProviderFor('').id, 'rainviewer');
});

// ---------- Settings ----------

test('default settings mirror the native app (Chicago, US units, max 20)', () => {
  const s = defaultSettings();
  assert.equal(s.locations.length, 1);
  assert.equal(s.locations[0].name, 'Chicago');
  assert.equal(s.locations[0].countryCode, 'US');
  assert.equal(s.units, UnitSystem.US);
  assert.equal(s.refreshIntervalMinutes, 15);
  assert.equal(MAX_FAVORITE_LOCATIONS, 20);
});

// ---------- Browser geolocation + reverse geocoding ----------

test('reverse geocode parser maps BigDataCloud response to a Location', () => {
  const loc = parseReverseGeocode(fixture('reverse_geocode_chicago.json'), 41.85003, -87.65005);
  assert.equal(loc.name, 'Chicago');
  assert.equal(loc.admin1, 'Illinois');
  assert.equal(loc.countryCode, 'US');
  assert.equal(loc.postalCode, '60608');
  assert.equal(loc.latitude, 41.85003);
  assert.equal(loc.longitude, -87.65005);
  assert.equal(loc.displayName, 'Chicago, Illinois');
  assert.equal(loc.isUS, true);
  assert.ok(loc.id.includes('chicago'));
});

test('reverse geocode parser falls back when city/locality missing', () => {
  const loc = parseReverseGeocode({ countryCode: 'aq', countryName: 'Antarctica' }, -77.85, 166.67);
  assert.equal(loc.name, 'Current location');
  assert.equal(loc.countryCode, 'AQ');
  assert.equal(loc.displayName, 'Current location, AQ');
});

test('detectCurrentLocation resolves null when geolocation is unsupported', async () => {
  // Node has no navigator.geolocation — same path as a non-secure context.
  assert.equal(await detectCurrentLocation(), null);
});
