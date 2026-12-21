/**
 * River names — OpenStreetMap waterways via the Overpass API.
 *
 * Why this exists: the Open-Meteo Flood API returns modelled discharge for a
 * grid cell but no river name. This module finds the nearest named waterway
 * to that grid cell so the UI can say which river the data most likely
 * refers to.
 *
 * Honest labeling: the named waterway is the nearest MAPPED one — the
 * modelled discharge refers to the grid cell's river, which may differ.
 * The UI states this caveat next to the name.
 *
 * Instances are tried in order (main instance first, then public mirrors).
 * CORS: `Access-Control-Allow-Origin: *` verified on the public mirrors;
 * the main instance was unreachable from the dev sandbox but is the
 * canonical global endpoint used by browser apps.
 */

import { distanceKm } from '../core/geo.js';

const OVERPASS_INSTANCES = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

/** Overpass QL: named waterways within `radiusM` of the point, with centers. */
export function buildOverpassQuery(lat, lon, radiusM = 15000, limit = 30) {
  return `[out:json][timeout:15];way(around:${radiusM},${lat},${lon})[waterway][name];out tags center ${limit};`;
}

/**
 * Pure parser — picks the nearest named waterway from an Overpass response.
 * Returns { name, waterway, distanceKm } or null when none qualify.
 * Elements without a name or center are skipped.
 */
export function parseOverpassRivers(data, lat, lon) {
  let best = null;
  for (const el of data?.elements ?? []) {
    const name = el.tags?.name;
    const center = el.center;
    if (!name || !center || !Number.isFinite(center.lat) || !Number.isFinite(center.lon)) continue;
    const d = distanceKm(lat, lon, center.lat, center.lon);
    if (!best || d < best.distanceKm) {
      best = { name, waterway: el.tags.waterway ?? '', distanceKm: d };
    }
  }
  return best;
}

/**
 * Nearest named waterway to a point. Tries each Overpass instance in order.
 * Returns { name, waterway, distanceKm }, or null when an instance answers
 * that no named waterway is nearby. Throws when every instance fails —
 * the caller degrades gracefully (discharge data still renders).
 */
export async function fetchNearestRiver(lat, lon, { signal, fetchFn, radiusM = 15000 } = {}) {
  const doFetch = fetchFn ?? fetch;
  let lastError = null;
  for (const instance of OVERPASS_INSTANCES) {
    const url = new URL(instance);
    url.search = new URLSearchParams({ data: buildOverpassQuery(lat, lon, radiusM) });
    try {
      const res = await doFetch(url, { signal });
      if (!res.ok) { lastError = new Error(`HTTP ${res.status}`); continue; }
      // Broken instances sometimes answer 200 with an XHTML error page —
      // res.json() throws there and we move to the next instance.
      const best = parseOverpassRivers(await res.json(), lat, lon);
      return best; // null = instance answered: no named waterway nearby
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      lastError = err;
    }
  }
  throw new Error(`river name lookup failed on all Overpass instances (${lastError?.message ?? 'unknown error'})`);
}
