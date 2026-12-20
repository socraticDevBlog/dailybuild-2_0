/**
 * Open-Meteo client — global geocoding + forecast.
 * Ported from fairweather/src/weather_client.cpp (same query parameters).
 * CORS: verified `Access-Control-Allow-Origin: *` on both endpoints.
 * Original project: https://github.com/lord3nd3r/fairweather
 * MIT License — Copyright (c) 2026 Kristopher Craig. See LICENSE.
 */

import { isValidCoordinates } from '../core/geo.js';

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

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
      precipProbability: h.precipitation_probability?.[i] ?? 0,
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
      precipProbabilityMax: d.precipitation_probability_max?.[i] ?? 0,
      windSpeedMaxKmh: d.wind_speed_10m_max?.[i] ?? 0,
      uvIndexMax: d.uv_index_max?.[i] ?? 0,
    });
  }
  return snapshot;
}
