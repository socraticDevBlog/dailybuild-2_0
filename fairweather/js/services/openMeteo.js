/**
 * Open-Meteo client — global geocoding + forecast.
 * Ported from fairweather/src/weather_client.cpp (same query parameters).
 * CORS: verified `Access-Control-Allow-Origin: *` on both endpoints.
 * Original project: https://github.com/lord3nd3r/fairweather
 * MIT License — Copyright (c) 2026 Kristopher Craig. See LICENSE.
 */

import { isValidCoordinates } from '../core/geo.js';

/** Coerce external numeric data — non-numeric values become the fallback. */
function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const AIR_QUALITY_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';
const FLOOD_URL = 'https://flood-api.open-meteo.com/v1/flood';

export function makeLocationId(name, lat, lon) {
  return `${name.toLowerCase().trim().replace(/\s+/g, '_')}_${lat.toFixed(3)}_${lon.toFixed(3)}`;
}

export function makeLocation(raw) {
  const loc = {
    id: makeLocationId(raw.name, raw.latitude, raw.longitude),
    name: raw.name ?? '',
    admin1: raw.admin1 ?? '',
    country: raw.country ?? '',
    countryCode: (raw.country_code ?? '').toUpperCase(),
    postalCode: raw.postcodes?.[0] ?? '',
    timezone: raw.timezone ?? '',
    latitude: raw.latitude,
    longitude: raw.longitude,
  };
  loc.displayName = displayName(loc);
  loc.isUS = loc.countryCode === 'US';
  loc.isCanada = loc.countryCode === 'CA';
  return loc;
}

export function displayName(loc) {
  const parts = [];
  if (loc.name) parts.push(loc.name);
  if (loc.admin1 && loc.admin1 !== loc.name) parts.push(loc.admin1);
  if (loc.countryCode && loc.countryCode !== 'US') parts.push(loc.countryCode);
  else if (!loc.admin1 && loc.country) parts.push(loc.country);
  return parts.join(', ');
}

/** Search locations worldwide by city name. Returns Location[]. */
export async function searchLocations(query, signal) {
  const q = query.trim();
  if (!q) return [];
  const url = new URL(GEOCODING_URL);
  url.search = new URLSearchParams({ name: q, count: '10', language: 'en', format: 'json' });
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Location search failed: HTTP ${res.status}`);
  const data = await res.json();
  return (data.results ?? [])
    .filter((r) => isValidCoordinates(r.latitude, r.longitude))
    .map(makeLocation);
}

/**
 * Fetch current + hourly + 7-day forecast. Returns a WeatherSnapshot:
 * { location, current, hourly[], daily[], fetchedAt, timezoneAbbrev }
 * Pure parsing is exported separately (parseForecast) for unit tests.
 */
export async function fetchWeather(location, signal) {
  const url = new URL(FORECAST_URL);
  url.search = new URLSearchParams({
    latitude: location.latitude.toFixed(5),
    longitude: location.longitude.toFixed(5),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
    hourly: 'temperature_2m,precipitation_probability,weather_code,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,uv_index_max',
    timezone: 'auto',
    forecast_days: '7',
  });
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Weather fetch failed: HTTP ${res.status}`);
  return parseForecast(await res.json(), location);
}

/** Pure parser — unit-testable against fixtures. */
export function parseForecast(data, location) {
  const cur = data.current;
  if (!cur) throw new Error('Could not parse weather forecast response.');
  const snapshot = {
    location,
    fetchedAt: new Date(),
    timezoneAbbrev: data.timezone_abbreviation ?? '',
    current: {
      valid: true,
      observedAt: cur.time,
      temperatureC: cur.temperature_2m,
      apparentTempC: cur.apparent_temperature,
      humidityPercent: cur.relative_humidity_2m,
      precipitationMm: cur.precipitation,
      weatherCode: cur.weather_code ?? -1,
      cloudCoverPercent: cur.cloud_cover,
      pressureHpa: cur.pressure_msl,
      windSpeedKmh: cur.wind_speed_10m,
      windGustsKmh: cur.wind_gusts_10m,
      windDirectionDeg: cur.wind_direction_10m,
      isDay: (cur.is_day ?? 1) !== 0,
    },
    hourly: [],
    daily: [],
  };

  const h = data.hourly ?? {};
  const hTimes = h.time ?? [];
  for (let i = 0; i < hTimes.length; i++) {
    snapshot.hourly.push({
      time: hTimes[i],
      temperatureC: h.temperature_2m?.[i] ?? 0,
      precipProbability: num(h.precipitation_probability?.[i]),
      weatherCode: h.weather_code?.[i] ?? -1,
      isDay: (h.is_day?.[i] ?? 1) !== 0,
    });
  }

  const d = data.daily ?? {};
  const dTimes = d.time ?? [];
  for (let i = 0; i < dTimes.length; i++) {
    snapshot.daily.push({
      date: new Date(`${dTimes[i]}T12:00:00`),
      weatherCode: d.weather_code?.[i] ?? -1,
      tempMaxC: d.temperature_2m_max?.[i] ?? 0,
      tempMinC: d.temperature_2m_min?.[i] ?? 0,
      sunriseIso: d.sunrise?.[i] ?? '',
      sunsetIso: d.sunset?.[i] ?? '',
      precipitationSumMm: d.precipitation_sum?.[i] ?? 0,
      precipProbabilityMax: num(d.precipitation_probability_max?.[i]),
      windSpeedMaxKmh: d.wind_speed_10m_max?.[i] ?? 0,
      uvIndexMax: d.uv_index_max?.[i] ?? 0,
    });
  }
  return snapshot;
}

// ---------- Extras: air quality, marine, flood (same keyless+CORS pattern) ----------

/** Current air quality (CAMS). Returns { observedAt, pm25, pm10, europeanAqi, usAqi }. */
export async function fetchAirQuality(location, signal) {
  const url = new URL(AIR_QUALITY_URL);
  url.search = new URLSearchParams({
    latitude: location.latitude.toFixed(5),
    longitude: location.longitude.toFixed(5),
    current: 'pm2_5,pm10,european_aqi,us_aqi',
    timezone: 'auto',
  });
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Air quality fetch failed: HTTP ${res.status}`);
  return parseAirQuality(await res.json());
}

export function parseAirQuality(data) {
  const cur = data.current;
  if (!cur) throw new Error('Could not parse air quality response.');
  return {
    observedAt: cur.time ?? '',
    pm25: cur.pm2_5 ?? null,
    pm10: cur.pm10 ?? null,
    europeanAqi: cur.european_aqi ?? null,
    usAqi: cur.us_aqi ?? null,
  };
}

/** Current marine conditions. Returns { observedAt, waveHeightM, wavePeriodS, swellHeightM }. */
export async function fetchMarine(location, signal) {
  const url = new URL(MARINE_URL);
  url.search = new URLSearchParams({
    latitude: location.latitude.toFixed(5),
    longitude: location.longitude.toFixed(5),
    current: 'wave_height,wave_period,swell_wave_height',
    timezone: 'auto',
  });
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Marine fetch failed: HTTP ${res.status}`);
  return parseMarine(await res.json());
}

export function parseMarine(data) {
  const cur = data.current;
  if (!cur) throw new Error('Could not parse marine response.');
  return {
    observedAt: cur.time ?? '',
    waveHeightM: cur.wave_height ?? null,
    wavePeriodS: cur.wave_period ?? null,
    swellHeightM: cur.swell_wave_height ?? null,
  };
}

/** 7-day river discharge (GloFAS). Returns { days: [{ date, discharge, mean }] }. */
export async function fetchFlood(location, signal) {
  const url = new URL(FLOOD_URL);
  url.search = new URLSearchParams({
    latitude: location.latitude.toFixed(5),
    longitude: location.longitude.toFixed(5),
    daily: 'river_discharge,river_discharge_mean',
    forecast_days: '7',
    timezone: 'auto',
  });
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Flood fetch failed: HTTP ${res.status}`);
  return parseFlood(await res.json());
}

export function parseFlood(data) {
  const d = data.daily;
  if (!d || !Array.isArray(d.time)) throw new Error('Could not parse flood response.');
  const days = d.time.map((date, i) => ({
    date,
    discharge: d.river_discharge?.[i] ?? null,
    mean: d.river_discharge_mean?.[i] ?? null,
  }));
  // Grid-cell coordinates the discharge refers to (snapped by the API) —
  // used to look up the nearest named river via OpenStreetMap.
  return { days, latitude: data.latitude ?? null, longitude: data.longitude ?? null };
}
