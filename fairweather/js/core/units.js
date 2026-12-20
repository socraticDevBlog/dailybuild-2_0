/**
 * Unit conversion & formatting — ported from fairweather/src/weather_utils.cpp
 * All internal storage is metric; conversion happens at display time.
 * Original project: https://github.com/lord3nd3r/fairweather
 * MIT License — Copyright (c) 2026 Kristopher Craig. See LICENSE.
 */

export const UnitSystem = Object.freeze({ US: 'us', METRIC: 'metric' });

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
