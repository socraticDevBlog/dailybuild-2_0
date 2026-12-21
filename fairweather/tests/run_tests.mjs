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
  prefersFahrenheit, defaultUnitsForCountry, formatWaveHeight, formatDischarge,
} from '../js/core/units.js';
import { weatherCodeDescription, weatherCodeCategory, WeatherCategory } from '../js/core/weatherCodes.js';
import { calculateMoonInfo } from '../js/core/moon.js';
import { buildDayPlainForecast } from '../js/core/narrative.js';
import { pointInRing, pointInGeometry, bboxAround } from '../js/core/geo.js';
import { parseForecast, makeLocation, parseAirQuality, parseMarine, parseFlood } from '../js/services/openMeteo.js';
import { parseNwsAlerts } from '../js/services/alerts/nwsProvider.js';
import { parseEcccAlerts } from '../js/services/alerts/ecccProvider.js';
import { alertProviderFor } from '../js/services/alerts/registry.js';
import { radarProviderFor } from '../js/services/radar/registry.js';
import { defaultSettings, MAX_FAVORITE_LOCATIONS } from '../js/state.js';
import { parseReverseGeocode, detectCurrentLocation } from '../js/services/geolocation.js';
import {
  satelliteForLongitude, timeSlots, dateSlots, tileUrl, findLatestImageryTime, createCloudLayer,
  GIBS_OVERLAYS, createGibsOverlayLayer,
} from '../js/services/satellite.js';
import { parseAurora, auroraPointsNear } from '../js/services/aurora.js';
import { parseEonet, parseUsgs, distanceKm, fetchHazards } from '../js/services/hazards.js';
import { europeanAqiLabel, usAqiLabel } from '../js/ui/extras.js';
import { parseMarsWeather, fetchMarsWeather } from '../js/services/space.js';
import { safeExternalUrl } from '../js/ui/map.js';
import { buildEcccStationsUrl, parseEcccStations, buildOverpassQuery, parseOverpassRivers, fetchNearestRiver } from '../js/services/river.js';
import { pointToPolylineDistanceKm } from '../js/core/geo.js';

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

// ---------- Cloud overlay (NASA GIBS infrared) ----------

test('satellite routing picks the nearest geostationary satellite', () => {
  assert.equal(satelliteForLongitude(-87.65).id, 'GOES-East', 'Chicago');
  assert.equal(satelliteForLongitude(-122.4).id, 'GOES-West', 'Seattle');
  assert.equal(satelliteForLongitude(151.2).id, 'Himawari', 'Sydney');
  assert.equal(satelliteForLongitude(72.9).id, 'Himawari', 'Mumbai');
  assert.equal(satelliteForLongitude(-0.1), null, 'London — beyond usable coverage');
  assert.equal(satelliteForLongitude(NaN), null);
  assert.equal(satelliteForLongitude(undefined), null);
});

test('time slots round down to 10-minute frames, newest first', () => {
  const slots = timeSlots(new Date('2026-12-20T22:43:27Z'));
  assert.equal(slots[0], '2026-12-20T22:40:00Z');
  assert.equal(slots[1], '2026-12-20T22:30:00Z');
  assert.equal(slots[6], '2026-12-20T21:40:00Z');
  assert.equal(slots.length, 7);
});

test('tile URL uses WMTS row-before-column order', () => {
  assert.equal(
    tileUrl('LAYER', '2026-12-20T22:20:00Z', 5, 7, 9),
    'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/LAYER/default/2026-12-20T22:20:00Z/GoogleMapsCompatible_Level6/5/9/7.png',
  );
});

test('findLatestImageryTime probes all candidate frames in parallel', async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, method: opts?.method });
    return { ok: url.includes('22:20:00Z') };
  };
  const t = await findLatestImageryTime('LAYER', {
    now: new Date('2026-12-20T22:43:00Z'), fetchFn,
  });
  assert.equal(t, '2026-12-20T22:20:00Z', 'newest existing frame wins');
  assert.equal(calls.length, 7, 'all candidate slots probed in parallel');
  assert.ok(calls.every((c) => c.method === 'HEAD'), 'probes with HEAD');
  assert.ok(calls.every((c) => c.url.endsWith('/0/0/0.png')), 'probes the z0 tile');
});

test('findLatestImageryTime throws when no recent frame exists', async () => {
  const fetchFn = async () => ({ ok: false });
  await assert.rejects(
    () => findLatestImageryTime('LAYER', { now: new Date('2026-12-20T22:43:00Z'), fetchFn }),
    /no recent satellite imagery/,
  );
});

test('createCloudLayer builds an upscaled Leaflet layer for the region', async () => {
  const captured = {};
  const L = { tileLayer: (url, opts) => { captured.url = url; captured.opts = opts; return {}; } };
  const fetchFn = async () => ({ ok: true });
  const { satellite, time } = await createCloudLayer(L, 151.2, {
    now: new Date('2026-12-20T22:43:00Z'), fetchFn,
  });
  assert.equal(satellite.id, 'Himawari');
  assert.equal(time, '2026-12-20T22:40:00Z');
  assert.ok(captured.url.includes('Himawari_AHI_Band13_Clean_Infrared'));
  assert.ok(captured.url.endsWith('/{z}/{y}/{x}.png'), 'Leaflet placeholders in WMTS order');
  assert.equal(captured.opts.maxNativeZoom, 6);
  assert.equal(captured.opts.maxZoom, 19);
});

test('createCloudLayer rejects regions without satellite coverage', async () => {
  const L = { tileLayer: () => { throw new Error('must not be called'); } };
  await assert.rejects(
    () => createCloudLayer(L, -0.1, { fetchFn: async () => ({ ok: true }) }),
    /no geostationary satellite coverage/,
  );
});

test('time slots support custom cadence; date slots step back days', () => {
  const half = timeSlots(new Date('2026-12-20T22:43:00Z'), 2, 30);
  assert.deepEqual(half, ['2026-12-20T22:30:00Z', '2026-12-20T22:00:00Z']);
  const days = dateSlots(new Date('2026-12-20T22:43:00Z'), 3);
  assert.deepEqual(days, ['2026-12-20', '2026-12-19', '2026-12-18']);
});

test('GIBS overlay layers build tile layers with the right cadence', async () => {
  assert.deepEqual(Object.keys(GIBS_OVERLAYS).sort(), ['precip', 'snow']);
  const captured = {};
  const L = { tileLayer: (url, opts) => { captured.url = url; captured.opts = opts; return {}; } };
  const fetchFn = async () => ({ ok: true });

  const precip = await createGibsOverlayLayer(L, 'precip', {
    now: new Date('2026-12-20T22:43:00Z'), fetchFn,
  });
  assert.ok(captured.url.includes('IMERG_Precipitation_Rate_30min'));
  assert.ok(captured.url.includes('T22:30:00Z'), '30-min frame cadence');
  assert.equal(captured.opts.maxNativeZoom, 6);
  assert.equal(precip.label, 'Precipitation rate');

  const snow = await createGibsOverlayLayer(L, 'snow', {
    now: new Date('2026-12-20T22:43:00Z'), fetchFn,
  });
  assert.ok(captured.url.includes('MODIS_Terra_NDSI_Snow_Cover'));
  assert.match(captured.url, /\/2026-12-20\//, 'daily date frame');
  assert.equal(captured.opts.maxNativeZoom, 8);

  await assert.rejects(() => createGibsOverlayLayer(L, 'bogus', { fetchFn }), /unknown GIBS overlay/);
});

// ---------- Extras: air quality, marine, flood ----------

test('air quality parser maps Open-Meteo response', () => {
  const aq = parseAirQuality(fixture('openmeteo_airquality_berlin.json'));
  assert.equal(aq.pm25, 24.2);
  assert.equal(aq.pm10, 25.9);
  assert.equal(aq.europeanAqi, 45);
  assert.equal(aq.usAqi, 67);
  assert.throws(() => parseAirQuality({}), /Could not parse/);
});

test('marine parser maps Open-Meteo response', () => {
  const m = parseMarine(fixture('openmeteo_marine_baltic.json'));
  assert.equal(m.waveHeightM, 0.04);
  assert.equal(m.wavePeriodS, 2.1);
  assert.equal(m.swellHeightM, 0.02);
  assert.throws(() => parseMarine({}), /Could not parse/);
});

test('flood parser maps 7 days of river discharge', () => {
  const f = parseFlood(fixture('openmeteo_flood_berlin.json'));
  assert.equal(f.days.length, 7);
  assert.equal(f.days[0].date, '2026-12-20');
  assert.equal(f.days[0].discharge, 0.24);
  assert.equal(f.days[0].mean, 0.24);
  assert.equal(f.latitude, 52.525, 'grid-cell latitude kept for river lookup');
  assert.equal(f.longitude, 13.425003, 'grid-cell longitude kept for river lookup');
  assert.throws(() => parseFlood({}), /Could not parse/);
});

// ---------- River names (ECCC hydrometric stations + OSM/Overpass) ----------
// eccc_hydrometric_stations_quebec.json is a REAL response captured live from
// api.weather.gc.ca (hydrometric-stations around Quebec City).
// overpass_rivers_berlin_real.json is a REAL response captured live from
// overpass.openstreetmap.fr (Berlin). overpass_rivers_berlin.json remains
// synthesized for parser edge cases (name:en preference, center fallback,
// unnamed-nearer-stream skip) that the real response does not exercise.

test('Overpass query targets named waterways around the point', () => {
  const q = buildOverpassQuery(52.525, 13.425);
  assert.ok(q.includes('around:8000,52.525,13.425'));
  assert.ok(q.includes('[waterway][name]'));
  assert.ok(q.includes('out tags geom 25'), 'full geometry for true distance');
  assert.ok(q.startsWith('[out:json]'));
});

test('point-to-polyline distance: on-line, offset, endpoint clamp, degenerate', () => {
  const line = [{ lat: 0, lon: -1 }, { lat: 0, lon: 1 }];
  assert.equal(pointToPolylineDistanceKm(0, 0, line), 0, 'point on the line');
  const d = pointToPolylineDistanceKm(0.01, 0, line);
  assert.ok(Math.abs(d - 1.1057) < 0.01, `0.01° latitude ≈ 1.106 km (got ${d})`);
  const endD = pointToPolylineDistanceKm(0, 0, [{ lat: 0, lon: 1 }, { lat: 0, lon: 2 }]);
  assert.ok(Math.abs(endD - 111.19) < 0.5, `clamps to nearest endpoint (got ${endD})`);
  assert.equal(pointToPolylineDistanceKm(0, 0, [{ lat: 0, lon: 0 }]), null, '<2 vertices');
  assert.equal(pointToPolylineDistanceKm(0, 0, []), null);
});

test('Overpass parser picks the nearest named waterway by true geometry', () => {
  const best = parseOverpassRivers(fixture('overpass_rivers_berlin.json'), 52.525, 13.425);
  assert.equal(best.name, 'Spree');
  assert.equal(best.waterway, 'river');
  assert.ok(best.distanceKm < 0.5, `geometry passes very close (got ${best.distanceKm} km)`);
  // The unnamed stream in the fixture is nearer still — it must be skipped.
  assert.equal(parseOverpassRivers({ elements: [] }, 52.525, 13.425), null);
  assert.equal(parseOverpassRivers({}, 52.525, 13.425), null);
  const unnamed = { elements: [{ type: 'way', tags: { waterway: 'stream' },
    geometry: [{ lat: 52.525, lon: 13.425 }, { lat: 52.526, lon: 13.426 }] }] };
  assert.equal(parseOverpassRivers(unnamed, 52.525, 13.425), null);
});

test('Overpass parser prefers name:en and falls back to way center', () => {
  const bilingual = { elements: [{
    type: 'way',
    tags: { name: 'Fleuve Saint-Laurent', 'name:en': 'Saint Lawrence River', waterway: 'river' },
    geometry: [{ lat: 46.800, lon: -71.200 }, { lat: 46.810, lon: -71.190 }],
  }] };
  const best = parseOverpassRivers(bilingual, 46.8, -71.2);
  assert.equal(best.name, 'Saint Lawrence River', 'name:en preferred over French name');

  const centerOnly = { elements: [{
    type: 'way', tags: { name: 'CenterOnly Brook', waterway: 'stream' },
    center: { lat: 52.53, lon: 13.43 },
  }] };
  const c = parseOverpassRivers(centerOnly, 52.525, 13.425);
  assert.equal(c.name, 'CenterOnly Brook', 'center fallback when geometry absent');
  assert.ok(c.distanceKm > 0.3 && c.distanceKm < 1.0);
});

test('Overpass parser trusts geometry over a misleading way center', () => {
  // Way A: center 100 km away, but its geometry passes through the query point.
  // Way B: center nearby, but its geometry is 100 km away.
  const data = { elements: [
    { type: 'way', tags: { name: 'A', waterway: 'river' },
      center: { lat: 53.5, lon: 13.4 },
      geometry: [{ lat: 52.52, lon: 13.42 }, { lat: 52.525, lon: 13.425 }, { lat: 52.53, lon: 13.43 }] },
    { type: 'way', tags: { name: 'B', waterway: 'river' },
      center: { lat: 52.53, lon: 13.43 },
      geometry: [{ lat: 53.5, lon: 13.4 }, { lat: 53.51, lon: 13.41 }] },
  ] };
  const best = parseOverpassRivers(data, 52.525, 13.425);
  assert.equal(best.name, 'A', 'true geometry distance beats misleading center');
  assert.ok(best.distanceKm < 0.01);
});

test('ECCC stations URL is a bounded bbox query around the point', () => {
  const u = buildEcccStationsUrl(46.8, -71.2);
  assert.equal(u.hostname, 'api.weather.gc.ca');
  assert.ok(u.pathname.includes('hydrometric-stations'));
  assert.equal(u.searchParams.get('f'), 'json');
  const bbox = u.searchParams.get('bbox').split(',').map(Number);
  assert.deepEqual(bbox, [-71.5, 46.5, -70.9, 47.1], 'lon/lat order, ±0.3° box');
});

test('ECCC parser picks the nearest station from a real response', () => {
  const best = parseEcccStations(fixture('eccc_hydrometric_stations_quebec.json'), 46.8, -71.2);
  assert.equal(best.name, 'SAINT-LAURENT (FLEUVE) A LA VILLE DE QUEBEC');
  assert.equal(best.stationNumber, '02PD003');
  assert.equal(best.source, 'eccc');
  assert.ok(best.distanceKm < 1.5, `St. Lawrence gauge is ~0.8 km away (got ${best.distanceKm})`);
  assert.equal(best.active, false, 'nearest gauge is discontinued — its name still identifies the river');
  assert.equal(parseEcccStations({ features: [] }, 46.8, -71.2), null);
  assert.equal(parseEcccStations({}, 46.8, -71.2), null);
  // Features without a usable name or point geometry are skipped.
  const broken = { features: [
    { properties: { STATION_NAME: '' }, geometry: { coordinates: [-71.2, 46.8] } },
    { properties: { STATION_NAME: 'X' }, geometry: { coordinates: null } },
    { properties: { STATION_NAME: 'Y' }, geometry: { type: 'LineString', coordinates: [[-71.2, 46.8], [-71.1, 46.9]] } },
  ] };
  assert.equal(parseEcccStations(broken, 46.8, -71.2), null);
});

test('Overpass parser works on a real openstreetmap.fr response', () => {
  const best = parseOverpassRivers(fixture('overpass_rivers_berlin_real.json'), 52.525, 13.425);
  assert.ok(best, 'a named waterway is found near the Berlin grid cell');
  assert.equal(best.source, 'osm');
  assert.ok(best.name.length > 0);
  assert.ok(best.distanceKm < 8, `within the 8 km tier (got ${best.distanceKm} km)`);
});

test('fetchNearestRiver prefers ECCC hydrometric stations when available', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('hydrometric-stations')) {
      return { ok: true, status: 200, json: async () => fixture('eccc_hydrometric_stations_quebec.json') };
    }
    throw new Error(`Overpass must not be called when ECCC answers: ${u}`);
  };
  const best = await fetchNearestRiver(46.8, -71.2, { fetchFn, cache: false });
  assert.equal(best.source, 'eccc');
  assert.equal(best.name, 'SAINT-LAURENT (FLEUVE) A LA VILLE DE QUEBEC');
  assert.equal(calls.length, 1, 'single ECCC request, no Overpass fallback');
});

test('fetchNearestRiver falls back across instances and degrades honestly', async () => {
  const fixtureData = fixture('overpass_rivers_berlin.json');
  const calls = [];
  const deadHosts = new Set(['overpass.openstreetmap.fr', 'overpass-api.de', 'z.overpass-api.de']);
  // ECCC answers empty (Berlin is not in Canada); the first three Overpass
  // instances fail, the fourth (lz4) answers → fallback works.
  const flaky = async (url) => {
    const u = String(url);
    const host = new URL(u).hostname;
    calls.push(host);
    if (host === 'api.weather.gc.ca') {
      return { ok: true, status: 200, json: async () => ({ features: [] }) };
    }
    if (deadHosts.has(host)) return { ok: false, status: 500 };
    return { ok: true, status: 200, json: async () => fixtureData };
  };
  const best = await fetchNearestRiver(52.525, 13.425, { fetchFn: flaky, cache: false });
  assert.equal(best.name, 'Spree');
  assert.equal(best.source, 'osm');
  assert.equal(calls.length, 5, 'ECCC + 3 dead instances + 1 mirror');

  // Instance answers with no waterways nearby at 8 km → one wider 25 km pass,
  // then null when that is empty too (one call per tier, first instance each).
  const radii = [];
  let emptyCalls = 0;
  const empty = async (url) => {
    const u = String(url);
    if (u.includes('hydrometric-stations')) {
      return { ok: true, status: 200, json: async () => ({ features: [] }) };
    }
    emptyCalls++;
    radii.push(new URL(u).searchParams.get('data'));
    return { ok: true, status: 200, json: async () => ({ elements: [] }) };
  };
  assert.equal(await fetchNearestRiver(52.525, 13.425, { fetchFn: empty, cache: false }), null);
  assert.equal(emptyCalls, 2, 'one authoritative empty answer per radius tier');
  assert.ok(radii[0].includes('around:8000') && radii[1].includes('around:25000'),
    'second pass uses the wider radius');

  // Empty at 8 km but a river found at 25 km → the wider pass wins.
  let widenCalls = 0;
  const widening = async (url) => {
    const u = String(url);
    if (u.includes('hydrometric-stations')) {
      return { ok: true, status: 200, json: async () => ({ features: [] }) };
    }
    widenCalls++;
    const data = new URL(u).searchParams.get('data');
    if (data.includes('around:8000')) return { ok: true, status: 200, json: async () => ({ elements: [] }) };
    return { ok: true, status: 200, json: async () => fixtureData };
  };
  const wide = await fetchNearestRiver(52.525, 13.425, { fetchFn: widening, cache: false });
  assert.equal(wide.name, 'Spree', 'river found by the wider 25 km pass');
  assert.equal(widenCalls, 2, 'narrow pass empty, wide pass found it');

  // Every source fails → throws a friendly error after trying ECCC + all seven.
  let downCalls = 0;
  const down = async () => { downCalls++; return { ok: false, status: 503 }; };
  await assert.rejects(
    () => fetchNearestRiver(52.525, 13.425, { fetchFn: down, cache: false }),
    /hydrometric and map services unreachable/,
  );
  assert.equal(downCalls, 8, 'ECCC + all seven Overpass instances tried');

  // 200 with a non-JSON body (broken-DB HTML error page) → moves on, then fails.
  const xhtml = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } });
  await assert.rejects(
    () => fetchNearestRiver(52.525, 13.425, { fetchFn: xhtml, cache: false }),
    /hydrometric and map services unreachable/,
  );

  // ECCC unreachable + Overpass authoritatively empty → still an error: we
  // cannot know whether a Canadian hydrometric station exists nearby.
  const ecccDownOverpassEmpty = async (url) => {
    const u = String(url);
    if (u.includes('hydrometric-stations')) return { ok: false, status: 503 };
    return { ok: true, status: 200, json: async () => ({ elements: [] }) };
  };
  await assert.rejects(
    () => fetchNearestRiver(46.8, -71.2, { fetchFn: ecccDownOverpassEmpty, cache: false }),
    /hydrometric and map services unreachable/,
  );
});

test('fetchNearestRiver caches results in localStorage', async () => {
  const store = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, writable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    },
  });
  try {
    let calls = 0;
    const fetchFn = async (url) => {
      calls++;
      const u = String(url);
      if (u.includes('hydrometric-stations')) {
        return { ok: true, status: 200, json: async () => ({ features: [] }) };
      }
      return { ok: true, status: 200, json: async () => fixture('overpass_rivers_berlin.json') };
    };
    const first = await fetchNearestRiver(52.525, 13.425, { fetchFn });
    const second = await fetchNearestRiver(52.525, 13.425, { fetchFn });
    assert.equal(first.name, 'Spree');
    assert.equal(second.name, 'Spree');
    assert.equal(calls, 2, 'second lookup served from cache, no network (ECCC + 1 Overpass call)');
    await fetchNearestRiver(48.575, 13.425, { fetchFn });
    assert.equal(calls, 4, 'different coordinates are a cache miss');
    // cache: false bypasses the cache entirely
    await fetchNearestRiver(52.525, 13.425, { fetchFn, cache: false });
    assert.equal(calls, 6, 'cache: false always queries');
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});

test('AQI band labels and extra unit formats', () => {
  assert.equal(europeanAqiLabel(15), 'Good');
  assert.equal(europeanAqiLabel(45), 'Moderate');
  assert.equal(europeanAqiLabel(120), 'Extremely poor');
  assert.equal(usAqiLabel(30), 'Good');
  assert.equal(usAqiLabel(67), 'Moderate');
  assert.equal(usAqiLabel(175), 'Unhealthy');
  assert.equal(usAqiLabel(350), 'Hazardous');
  assert.equal(europeanAqiLabel(null), '');

  assert.equal(formatWaveHeight(2, UnitSystem.METRIC), '2.0 m');
  assert.equal(formatWaveHeight(2, UnitSystem.US), '6.6 ft');
  assert.equal(formatWaveHeight(null, UnitSystem.US), '--');
  assert.equal(formatDischarge(0.24, UnitSystem.METRIC), '0.24 m³/s');
  assert.equal(formatDischarge(100, UnitSystem.US), '3,531 cfs');
  assert.equal(formatDischarge(null, UnitSystem.METRIC), '--');
});

// ---------- Aurora oval (NOAA SWPC) ----------

test('aurora parser normalizes 0-360 longitudes', () => {
  const a = parseAurora(fixture('swpc_aurora_sample.json'));
  assert.equal(a.points.length, 150);
  assert.ok(a.points.every((p) => p.lon >= -180 && p.lon <= 180), 'longitudes normalized');
  assert.ok(a.observedAt.includes('2026-12-20'));
  assert.ok(a.forecastAt.length > 0);
  // Synthetic 0-360 check.
  const synth = parseAurora({ coordinates: [[350, 60, 15], [-100, 55, 5]] });
  assert.equal(synth.points[0].lon, -10);
  assert.equal(synth.points[1].lon, -100);
});

test('auroraPointsNear filters by radius and probability threshold', () => {
  const a = parseAurora(fixture('swpc_aurora_sample.json'));
  const near = auroraPointsNear(a.points, 62, -60, { radiusDeg: 25, minValue: 10 });
  assert.ok(near.length > 0, 'fixture points near their own center pass');
  assert.ok(near.every((p) => p.value >= 10));
  const none = auroraPointsNear(a.points, 62, -60, { minValue: 50 });
  assert.equal(none.length, 0, 'threshold above fixture max filters everything');
  const far = auroraPointsNear(a.points, -30, 120, { radiusDeg: 25, minValue: 0 });
  assert.equal(far.length, 0, 'antipodal location filters everything');
});

// ---------- Natural hazards (EONET + USGS) ----------

test('EONET parser normalizes events (latest geometry wins)', () => {
  const events = parseEonet(fixture('eonet_events_sample.json'));
  assert.equal(events.length, 3);
  const first = events.find((e) => e.id === 'EONET_27297');
  assert.ok(first, 'fixture event present');
  assert.equal(first.source, 'NASA EONET');
  assert.equal(first.category, 'Wildfires');
  assert.ok(Number.isFinite(first.lat) && Number.isFinite(first.lon));
  assert.ok(first.time > 0);
  assert.equal(parseEonet({}).length, 0);
  // Polygon events are approximated by outer-ring centroid.
  const poly = parseEonet({ events: [{ id: 'X', title: 'Fire', categories: [],
    geometry: [{ date: '2026-12-20T00:00:00Z', type: 'Polygon',
      coordinates: [[[0, 0], [2, 0], [2, 2], [0, 0]]] }] }] });
  assert.equal(poly.length, 1);
  // Ring [[0,0],[2,0],[2,2],[0,0]] — mean of the 4 points (closing point included).
  assert.ok(Math.abs(poly[0].lon - 1) < 0.01 && Math.abs(poly[0].lat - 0.5) < 0.01);
});

test('USGS parser normalizes quake features', () => {
  const quakes = parseUsgs(fixture('usgs_quakes_sample.json'));
  assert.equal(quakes.length, 5);
  assert.equal(quakes[0].source, 'USGS');
  assert.equal(quakes[0].category, 'Earthquake');
  assert.equal(quakes[0].magnitude, 3.5);
  assert.ok(quakes.every((q) => Number.isFinite(q.lat) && Number.isFinite(q.lon)));
  assert.equal(parseUsgs({}).length, 0);
});

test('distanceKm haversine sanity checks', () => {
  assert.ok(Math.abs(distanceKm(0, 0, 0, 1) - 111.19) < 0.1, '1 degree at equator');
  assert.ok(Math.abs(distanceKm(41.85, -87.65, 40.71, -74.0) - 1145) < 15, 'Chicago-NYC');
  assert.equal(distanceKm(10, 20, 10, 20), 0);
});

test('fetchHazards combines sources, each failing independently', async () => {
  const eonetFixture = fixture('eonet_events_sample.json');
  const usgsFixture = fixture('usgs_quakes_sample.json');
  const fetchFn = async (url) => {
    const u = String(url);
    if (u.includes('eonet')) return { ok: true, json: async () => eonetFixture };
    if (u.includes('usgs')) return { ok: true, json: async () => usgsFixture };
    throw new Error('unexpected url');
  };
  // Location near the EONET fixture events (Texas wildfire ~29.7N, -93.9W).
  const hazards = await fetchHazards(29.7, -93.9, { fetchFn });
  assert.ok(hazards.length > 0);
  assert.ok(hazards.some((h) => h.source === 'NASA EONET'), 'EONET within radius included');
  assert.ok(hazards.some((h) => h.source === 'USGS'), 'USGS included');
  assert.ok(hazards.every((h, i) => i === 0 || hazards[i - 1].time >= h.time), 'newest first');

  // EONET fails, USGS succeeds — still returns quakes.
  const flakyFetch = async (url) => {
    const u = String(url);
    if (u.includes('eonet')) return { ok: false, status: 500 };
    return { ok: true, json: async () => usgsFixture };
  };
  const partial = await fetchHazards(29.7, -93.9, { fetchFn: flakyFetch });
  assert.ok(partial.length > 0);
  assert.ok(partial.every((h) => h.source === 'USGS'));

  // EONET events beyond the radius are filtered out.
  const far = await fetchHazards(-30, 120, { fetchFn });
  assert.ok(far.every((h) => h.source === 'USGS'), 'distant EONET events excluded');
});

// ---------- Space: Mars (NASA InSight) ----------

test('Mars weather parser maps InSight sols, newest first', () => {
  const mars = parseMarsWeather(fixture('nasa_insight_mars.json'));
  assert.equal(mars.sols.length, 3);
  assert.equal(mars.sols[0].sol, '681', 'newest sol first');
  const latest = mars.sols[0];
  assert.equal(latest.season, 'fall');
  assert.ok(Math.abs(latest.tempC.av - (-62.434)) < 0.001, 'air temp avg °C');
  assert.ok(latest.tempC.mn < latest.tempC.av && latest.tempC.av < latest.tempC.mx);
  assert.ok(Math.abs(latest.pressurePa.av - 743.55) < 0.01, 'pressure Pa');
  assert.ok(latest.windMs.av > 0, 'wind speed m/s');
  assert.equal(latest.windDir, 'WNW', 'most common wind direction');
  assert.ok(latest.firstUtc.includes('2020-10-25'));
});

test('Mars weather parser tolerates missing instruments and bad input', () => {
  const partial = parseMarsWeather({ sol_keys: ['5'], '5': { First_UTC: '2021-01-01T00:00:00Z' } });
  assert.equal(partial.sols.length, 1);
  assert.equal(partial.sols[0].tempC, null);
  assert.equal(partial.sols[0].windDir, null);
  assert.throws(() => parseMarsWeather(null), /Could not parse/);
  assert.throws(() => parseMarsWeather({ sol_keys: [] }), /No Mars sols/);
});

test('fetchMarsWeather maps NASA API errors to helpful messages', async () => {
  const fixtureData = fixture('nasa_insight_mars.json');
  const okFetch = async () => ({ ok: true, status: 200, json: async () => fixtureData });
  const mars = await fetchMarsWeather('DEMO_KEY', { fetchFn: okFetch });
  assert.equal(mars.sols.length, 3);

  const keyFetch = async (url) => {
    assert.ok(String(url).includes('api_key=MY_KEY'), 'api key passed through');
    return { ok: false, status: 403, json: async () => ({}) };
  };
  await assert.rejects(() => fetchMarsWeather('MY_KEY', { fetchFn: keyFetch }), /API key missing or invalid/);

  const limitedFetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
  await assert.rejects(() => fetchMarsWeather('DEMO_KEY', { fetchFn: limitedFetch }), /rate limit/);

  const downFetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
  await assert.rejects(() => fetchMarsWeather('DEMO_KEY', { fetchFn: downFetch }), /HTTP 500/);
});

// ---------- Security: URL scheme validation & data coercion ----------

test('safeExternalUrl allows only http/https URLs', () => {
  assert.equal(safeExternalUrl('javascript:alert(1)'), null);
  assert.equal(safeExternalUrl('JaVaScRiPt:alert(1)'), null, 'case-insensitive scheme');
  assert.equal(safeExternalUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(safeExternalUrl('vbscript:msgbox(1)'), null);
  assert.equal(safeExternalUrl('//evil.com/x'), null, 'protocol-relative rejected');
  assert.equal(safeExternalUrl('not a url'), null);
  assert.equal(safeExternalUrl(''), null);
  assert.equal(safeExternalUrl('   '), null);
  assert.equal(safeExternalUrl(null), null);
  assert.equal(safeExternalUrl(undefined), null);
  assert.equal(safeExternalUrl(42), null, 'non-string rejected');
  assert.equal(safeExternalUrl('https://example.com/event?a=1&b=2'), 'https://example.com/event?a=1&b=2');
  assert.equal(safeExternalUrl('http://example.com'), 'http://example.com/');
  assert.equal(safeExternalUrl('HTTPS://EXAMPLE.COM/Path'), 'https://example.com/Path', 'normalized');
});

test('parseForecast coerces non-numeric external values to 0', () => {
  const data = JSON.parse(JSON.stringify(fixture('openmeteo_toronto.json')));
  data.hourly.precipitation_probability[0] = '<img src=x onerror=alert(1)>';
  data.daily.precipitation_probability_max[0] = 'javascript:alert(1)';
  const snap = parseForecast(data, makeLocation({ name: 'X', latitude: 1, longitude: 2 }));
  assert.equal(snap.hourly[0].precipProbability, 0, 'HTML payload coerced to 0');
  assert.equal(snap.daily[0].precipProbabilityMax, 0, 'javascript: payload coerced to 0');
  assert.equal(typeof snap.hourly[0].precipProbability, 'number');
});
