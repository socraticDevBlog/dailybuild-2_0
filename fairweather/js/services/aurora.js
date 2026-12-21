/**
 * Aurora oval forecast — NOAA SWPC OVATION Prime model.
 * Keyless JSON, CORS: verified `Access-Control-Allow-Origin: *`.
 * Endpoint: https://services.swpc.noaa.gov/json/ovation_aurora_latest.json
 *
 * Response: { 'Observation Time', 'Forecast Time', 'Data Format',
 *              coordinates: [[lon, lat, value], ...] }
 * - coordinates is a ~1° global grid (65k points); longitudes are 0-360
 *   and are normalized to -180..180 here.
 * - value is the aurora probability (percent); currently observed 0-30.
 * Rendered as circle markers near the active location (see ui/map.js).
 */

const AURORA_URL = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';

/** Pure parser — unit-testable against fixtures. */
export function parseAurora(data) {
  const points = (data.coordinates ?? []).map(([lon, lat, value]) => ({
    lon: lon > 180 ? lon - 360 : lon,
    lat,
    value,
  }));
  return {
    observedAt: data['Observation Time'] ?? '',
    forecastAt: data['Forecast Time'] ?? '',
    points,
  };
}

export async function fetchAurora(signal) {
  const res = await fetch(AURORA_URL, { signal });
  if (!res.ok) throw new Error(`Aurora forecast unavailable: HTTP ${res.status}`);
  return parseAurora(await res.json());
}

function angularDistanceDeg(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Points near a location above a probability threshold — keeps the marker
 * count sane (the raw grid is ~65k points worldwide).
 */
export function auroraPointsNear(points, lat, lon, { radiusDeg = 25, minValue = 10 } = {}) {
  return points.filter((p) =>
    p.value >= minValue &&
    Math.abs(p.lat - lat) <= radiusDeg &&
    angularDistanceDeg(p.lon, lon) <= radiusDeg);
}
