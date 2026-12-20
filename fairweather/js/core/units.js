/**
 * Unit conversion & formatting — ported from fairweather/src/weather_utils.cpp
 * All internal storage is metric; conversion happens at display time.
 * Original project: https://github.com/lord3nd3r/fairweather
 * MIT License — Copyright (c) 2026 Kristopher Craig. See LICENSE.
 */

export const UnitSystem = Object.freeze({ US: 'us', METRIC: 'metric' });

/**
 * Countries/territories that conventionally report weather in Fahrenheit
 * (ISO 3166-1 alpha-2): the US and its territories, plus the handful of
 * other countries where Fahrenheit remains in common use.
 */
const FAHRENHEIT_COUNTRY_CODES = [
  'US', 'PR', 'GU', 'VI', 'AS', 'MP', // United States + territories
  'BS', 'BZ', 'KY', 'PW',             // Bahamas, Belize, Cayman Is., Palau
  'LR', 'MM',                         // Liberia, Myanmar
];

/** True when the country conventionally reports weather in Fahrenheit. */
export function prefersFahrenheit(countryCode) {
  return FAHRENHEIT_COUNTRY_CODES.includes((countryCode ?? '').toUpperCase());
}

/**
 * Default unit system for a detected country — Celsius everywhere except
 * Fahrenheit countries. Returns null when the country is unknown so the
 * caller can keep its existing default.
 */
export function defaultUnitsForCountry(countryCode) {
  const code = (countryCode ?? '').toUpperCase();
  if (!code) return null;
  return prefersFahrenheit(code) ? UnitSystem.US : UnitSystem.METRIC;
}

export function celsiusToFahrenheit(c) { return c * 9 / 5 + 32; }
export function kmhToMph(kmh) { return kmh * 0.6213711922; }
export function hpaToInHg(hpa) { return hpa * 0.0295299831; }
export function mmToInches(mm) { return mm / 25.4; }

/** Magnus formula — ported from calculateDewPointC() */
export function calculateDewPointC(tempC, humidityPercent) {
  const rh = Math.min(100, Math.max(1, humidityPercent));
  const a = 17.625, b = 243.04;
  const gamma = Math.log(rh / 100) + (a * tempC) / (b + tempC);
  return (b * gamma) / (a - gamma);
}

const COMPASS = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
export function compassDirection(degrees) {
  const normalized = ((degrees % 360) + 360) % 360;
  const idx = Math.floor((normalized + 11.25) / 22.5) % 16;
  return COMPASS[idx];
}

export function formatTemp(tempC, units, decimals = 0) {
  return units === UnitSystem.US
    ? `${celsiusToFahrenheit(tempC).toFixed(decimals)}°F`
    : `${tempC.toFixed(decimals)}°C`;
}

export function formatTempShort(tempC, units) {
  const val = units === UnitSystem.US ? celsiusToFahrenheit(tempC) : tempC;
  return `${Math.round(val)}°`;
}

export function formatWindSpeed(kmh, units) {
  return units === UnitSystem.US
    ? `${Math.round(kmhToMph(kmh))} mph`
    : `${Math.round(kmh)} km/h`;
}

export function formatWind(kmh, directionDeg, units) {
  return `${compassDirection(directionDeg)} ${formatWindSpeed(kmh, units)}`;
}

export function formatPressure(hpa, units) {
  return units === UnitSystem.US
    ? `${hpaToInHg(hpa).toFixed(2)} inHg`
    : `${hpa.toFixed(1)} hPa`;
}

export function formatPrecip(mm, units) {
  return units === UnitSystem.US
    ? `${mmToInches(mm).toFixed(2)} in`
    : `${mm.toFixed(1)} mm`;
}

/** Wave height — metres internally, feet for US units. */
export function formatWaveHeight(m, units) {
  if (m === null || m === undefined) return '--';
  return units === UnitSystem.US
    ? `${(m * 3.28084).toFixed(1)} ft`
    : `${m.toFixed(1)} m`;
}

/** River discharge — m³/s internally, ft³/s (cfs) for US units. */
export function formatDischarge(m3s, units) {
  if (m3s === null || m3s === undefined) return '--';
  return units === UnitSystem.US
    ? `${Math.round(m3s * 35.3147).toLocaleString()} cfs`
    : `${m3s.toFixed(m3s < 10 ? 2 : 1)} m³/s`;
}
