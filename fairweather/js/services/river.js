/**
 * River names — two real, keyless sources, tried in order:
 *
 * 1. ECCC MSC GeoMet hydrometric stations (Canada) — the nearest real gauging
 *    station to the flood grid cell. Station names identify the measured river
 *    (e.g. "SAINT-LAURENT (FLEUVE) A LA VILLE DE QUEBEC"). Verified live:
 *    keyless, CORS `*`, OGC API - Features GeoJSON.
 * 2. OpenStreetMap waterways via the Overpass API (global fallback) — the
 *    nearest named waterway by true point-to-polyline distance. Instances are
 *    tried in order; overpass.openstreetmap.fr is first because it was
 *    verified live (global coverage, CORS `*`, valid JSON) while several other
 *    public instances answer HTML error pages or are unreachable.
 *
 * Why this exists: the Open-Meteo Flood API returns modelled discharge for a
 * grid cell but no river name. This module finds the nearest named river to
 * that grid cell so the UI can say which river the data most likely refers to.
 *
 * Honest labeling: the name comes from the nearest station/waterway — the
 * modelled discharge refers to the grid cell's river, which may differ. The
 * UI states this caveat next to the name.
 *
 * Robustness:
 * - ECCC is tried first for every location; outside Canada it answers an empty
 *   FeatureCollection and the global Overpass fallback runs.
 * - Two Overpass radius tiers: 8 km first, then one wider 25 km pass only when
 *   the first comes up empty.
 * - Broken instances that answer 200 with an HTML error page are detected
 *   (JSON parse fails) and skipped.
 * - Results are cached in localStorage (30 days; 24 h for "no river nearby")
 *   because river names are stable. Pass `cache: false` to bypass (tests).
 */

import { distanceKm, pointToPolylineDistanceKm } from '../core/geo.js';

// --- Source 1: ECCC hydrometric stations (Canada) ---

const ECCC_STATIONS_URL = 'https://api.weather.gc.ca/collections/hydrometric-stations/items';
/** Half-size of the bbox around the point, in degrees (~33 km N-S). */
const ECCC_BBOX_DEG = 0.3;
const ECCC_LIMIT = 100;

// --- Source 2: OSM waterways via Overpass (global fallback) ---

const OVERPASS_INSTANCES = [
  'https://overpass.openstreetmap.fr/api/interpreter', // verified live: global, CORS *, JSON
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

// --- ECCC ---

/** OGC API - Features bbox query (lon/lat, CRS84) around the point. */
export function buildEcccStationsUrl(lat, lon, halfBoxDeg = ECCC_BBOX_DEG) {
  const url = new URL(ECCC_STATIONS_URL);
  url.search = new URLSearchParams({
    f: 'json',
    limit: String(ECCC_LIMIT),
    bbox: [lon - halfBoxDeg, lat - halfBoxDeg, lon + halfBoxDeg, lat + halfBoxDeg]
      .map((n) => n.toFixed(4)).join(','),
  });
  return url;
}

/**
 * Pure parser — picks the nearest station from an ECCC GeoJSON
 * FeatureCollection. The nearest station wins regardless of status: we borrow
 * its name to identify the river, and a discontinued gauge still names the
 * river it used to measure. Returns
 * { name, distanceKm, stationNumber, active, source: 'eccc' } or null.
 */
export function parseEcccStations(data, lat, lon) {
  let best = null;
  for (const f of data?.features ?? []) {
    const p = f?.properties ?? {};
    const name = typeof p.STATION_NAME === 'string' ? p.STATION_NAME.trim() : '';
    const coords = f?.geometry?.coordinates;
    if (!name || !Array.isArray(coords) || coords.length < 2) continue;
    const [slon, slat] = coords;
    if (!Number.isFinite(slat) || !Number.isFinite(slon)) continue;
    const d = distanceKm(lat, lon, slat, slon);
    if (!Number.isFinite(d)) continue;
    if (!best || d < best.distanceKm) {
      best = {
        name,
        distanceKm: d,
        stationNumber: typeof p.STATION_NUMBER === 'string' ? p.STATION_NUMBER : '',
        active: p.STATUS_EN === 'Active',
        source: 'eccc',
      };
    }
  }
  return best;
}

// --- Overpass ---

/** Overpass QL: named waterways within `radiusM`, with full geometry. */
export function buildOverpassQuery(lat, lon, radiusM = 8000, limit = 25) {
  return `[out:json][timeout:25];way(around:${radiusM},${lat},${lon})[waterway][name];out tags geom ${limit};`;
}

/**
 * Pure parser — picks the nearest named waterway from an Overpass response.
 * Prefers `name:en` over `name`; measures true point-to-polyline distance
 * from `geometry`, falling back to the way `center` when geometry is absent.
 * Returns { name, waterway, distanceKm, source: 'osm' } or null.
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
      best = { name, waterway: el.tags.waterway ?? '', distanceKm: d, source: 'osm' };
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

// --- Combined lookup ---

/**
 * Query one Overpass radius tier across all instances, in order.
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
 * Nearest named river to a point. Tries ECCC hydrometric stations first
 * (real gauge names, Canada), then the global Overpass fallback (two radius
 * tiers). Returns { name, distanceKm, source, ... }, or null when every source
 * that answered found nothing nearby. Throws when no source produced a usable
 * answer — the caller degrades gracefully (discharge still renders).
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
  let ecccFailed = false;

  // 1) ECCC hydrometric stations — real gauge names (Canada). Outside Canada
  //    this answers an empty FeatureCollection and we fall through.
  try {
    const res = await doFetch(buildEcccStationsUrl(lat, lon), { signal });
    if (res.ok) {
      const best = parseEcccStations(await res.json(), lat, lon);
      if (best) {
        if (cache) cacheSet(key, best);
        return best;
      }
    } else {
      ecccFailed = true;
      lastError = new Error(`ECCC HTTP ${res.status}`);
    }
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    ecccFailed = true;
    lastError = err;
  }

  // 2) Global fallback: OSM waterways via Overpass, narrow tier then wide.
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

  if (anyEmpty && !lastError && !ecccFailed) {
    // Every source that answered found nothing nearby.
    if (cache) cacheSet(key, null);
    return null;
  }
  if (typeof console !== 'undefined') {
    console.warn('fetchNearestRiver: all river-name sources failed:', lastError);
  }
  throw new Error('river name lookup failed (hydrometric and map services unreachable)');
}
