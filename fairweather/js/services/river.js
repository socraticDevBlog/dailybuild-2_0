/**
 * River names — OpenStreetMap waterways via the Overpass API.
 *
 * Why this exists: the Open-Meteo Flood API returns modelled discharge for a
 * grid cell but no river name. This module finds the nearest named waterway
 * to that grid cell so the UI can say which river the data most likely
 * refers to.
 *
 * Honest labeling: the named waterway is the nearest MAPPED one (true
 * point-to-polyline distance) — the modelled discharge refers to the grid
 * cell's river, which may differ. The UI states this caveat next to the name.
 *
 * Robustness:
 * - Instances are tried in order (main instance + its secondary servers,
 *   then public mirrors). CORS `Access-Control-Allow-Origin: *` verified on
 *   the public mirrors; the main instance was unreachable from the dev
 *   sandbox but is the canonical global endpoint used by browser apps.
 * - Two radius tiers: 8 km first, then one wider 25 km pass only when the
 *   first comes up empty — better coverage in sparsely mapped areas without
 *   paying for a heavy query everywhere.
 * - The query is kept light (geometry of up to 25 ways) to stay under rate
 *   limits; broken instances that answer 200 with an HTML error page are
 *   detected (JSON parse fails) and skipped.
 * - Results are cached in localStorage (30 days; 24 h for "no river nearby")
 *   because river names are stable — one query per location instead of one
 *   per refresh. Pass `cache: false` to bypass (used by tests).
 */

import { distanceKm, pointToPolylineDistanceKm } from '../core/geo.js';

const OVERPASS_INSTANCES = [
  'https://overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.nchc.org.tw/api/interpreter',
];

/** Radius tiers in metres: narrow first, one wider pass only if empty. */
const RADIUS_TIERS_M = [8000, 25000];

const CACHE_PREFIX = 'fairweather.river.';
const CACHE_TTL_MS = 30 * 86400000;      // named rivers are stable
const CACHE_NULL_TTL_MS = 86400000;      // "no river nearby" re-checks daily

/** Overpass QL: named waterways within `radiusM`, with full geometry. */
export function buildOverpassQuery(lat, lon, radiusM = 8000, limit = 25) {
  return `[out:json][timeout:25];way(around:${radiusM},${lat},${lon})[waterway][name];out tags geom ${limit};`;
}

/**
 * Pure parser — picks the nearest named waterway from an Overpass response.
 * Prefers `name:en` over `name`; measures true point-to-polyline distance
 * from `geometry`, falling back to the way `center` when geometry is absent.
 * Returns { name, waterway, distanceKm } or null when none qualify.
 */
export function parseOverpassRivers(data, lat, lon) {
  let best = null;
  for (const el of data?.elements ?? []) {
    const name = el.tags?.['name:en'] ?? el.tags?.name;
    if (!name) continue;
    let d = null;
    if (Array.isArray(el.geometry) && el.geometry.length >= 2) {
      d = pointToPolylineDistanceKm(lat, lon, el.geometry);
    } else if (el.center && Number.isFinite(el.center.lat) && Number.isFinite(el.center.lon)) {
      d = distanceKm(lat, lon, el.center.lat, el.center.lon);
    }
    if (d === null || !Number.isFinite(d)) continue;
    if (!best || d < best.distanceKm) {
      best = { name, waterway: el.tags.waterway ?? '', distanceKm: d };
    }
  }
  return best;
}

// --- localStorage cache (guarded: absent in Node and some privacy modes) ---

function cacheKey(lat, lon) {
  return `${CACHE_PREFIX}${lat.toFixed(3)},${lon.toFixed(3)}`;
}

/** Returns the cached value (may be null = "no river nearby"), or undefined on miss. */
function cacheGet(key) {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    const raw = localStorage.getItem(key);
    if (!raw) return undefined;
    const entry = JSON.parse(raw);
    if (typeof entry.ts !== 'number' || Date.now() - entry.ts > entry.ttl) return undefined;
    return entry.value;
  } catch {
    return undefined;
  }
}

function cacheSet(key, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    const ttl = value === null ? CACHE_NULL_TTL_MS : CACHE_TTL_MS;
    localStorage.setItem(key, JSON.stringify({ ts: Date.now(), ttl, value }));
  } catch {
    // storage full / blocked — caching is best-effort only
  }
}

/**
 * Query one radius tier across all instances, in order.
 * Returns { status: 'found', best } | { status: 'empty' } | { status: 'failed', error }.
 * 'empty' means an instance authoritatively answered with no named waterway
 * within this radius; 'failed' means no instance produced a usable answer.
 */
async function queryTier(doFetch, lat, lon, radiusM, signal) {
  let lastError = null;
  for (const instance of OVERPASS_INSTANCES) {
    const url = new URL(instance);
    url.search = new URLSearchParams({ data: buildOverpassQuery(lat, lon, radiusM) });
    try {
      const res = await doFetch(url, { signal });
      if (!res.ok) { lastError = new Error(`HTTP ${res.status}`); continue; }
      // Broken instances sometimes answer 200 with an HTML error page —
      // res.json() throws there and we move to the next instance.
      const best = parseOverpassRivers(await res.json(), lat, lon);
      return best ? { status: 'found', best } : { status: 'empty' };
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      lastError = err;
    }
  }
  return { status: 'failed', error: lastError };
}

/**
 * Nearest named waterway to a point. Tries the narrow radius tier first,
 * then one wider tier only if the narrow one came up empty. Within each
 * tier, instances are tried in order.
 * Returns { name, waterway, distanceKm }, or null when every tier that
 * answered found no named waterway. Throws when no instance produced a
 * usable answer — the caller degrades gracefully (discharge still renders).
 * Results are cached in localStorage unless `cache: false` is passed.
 */
export async function fetchNearestRiver(lat, lon, { signal, fetchFn, cache = true } = {}) {
  const key = cacheKey(lat, lon);
  if (cache) {
    const cached = cacheGet(key);
    if (cached !== undefined) return cached;
  }
  const doFetch = fetchFn ?? fetch;
  let lastError = null;
  let anyEmpty = false;

  for (const radiusM of RADIUS_TIERS_M) {
    const result = await queryTier(doFetch, lat, lon, radiusM, signal);
    if (result.status === 'found') {
      if (cache) cacheSet(key, result.best);
      return result.best;
    }
    if (result.status === 'empty') {
      anyEmpty = true;
      lastError = null;
      continue; // authoritative "nothing within this radius" → try wider
    }
    lastError = result.error;
    break; // no instance answered at this radius — a wider query won't help
  }

  if (anyEmpty && !lastError) {
    // Every tier that answered found nothing within its radius.
    if (cache) cacheSet(key, null);
    return null;
  }
  if (typeof console !== 'undefined') {
    console.warn('fetchNearestRiver: all Overpass instances failed:', lastError);
  }
  throw new Error('river name lookup failed (Overpass unreachable or rate-limited)');
}
