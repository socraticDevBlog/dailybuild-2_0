/**
 * Cloud overlay — NASA GIBS geostationary Clean Infrared imagery.
 * Bright/cold areas are high cloud tops: the storm clouds where rain and
 * snow form. Rendered under the radar layer so both are visible together.
 *
 * Keyless, CORS: verified `Access-Control-Allow-Origin: *`.
 * Frames every 10 min, imagery lags real time ~20-30 min (probed backwards),
 * max native zoom 6 (clouds are large-scale; Leaflet upscales).
 *
 * Tile URL (WMTS REST — note row/col order is {z}/{y}/{x}):
 *   https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/{layer}/default/{time}/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png
 */

const GIBS_URL = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
const TILE_MATRIX_SET = 'GoogleMapsCompatible_Level6';
const MAX_NATIVE_ZOOM = 6;
/** Geostationary imagery is usable out to ~70° from the sub-satellite point. */
const MAX_COVERAGE_DEG = 70;
const SLOT_MINUTES = 10;
/** How far back to probe for the latest frame (covers imager latency). */
const MAX_SLOTS_BACK = 6;

const SATELLITES = [
  { id: 'GOES-East', lon: -75.2, layer: 'GOES-East_ABI_Band13_Clean_Infrared' },
  { id: 'GOES-West', lon: -137.0, layer: 'GOES-West_ABI_Band13_Clean_Infrared' },
  { id: 'Himawari', lon: 140.7, layer: 'Himawari_AHI_Band13_Clean_Infrared' },
];

function angularDistanceDeg(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Nearest geostationary satellite for a longitude, or null when the region
 * is beyond usable coverage (e.g. Europe/Africa/Middle East — no Meteosat
 * on GIBS).
 */
export function satelliteForLongitude(lon) {
  if (!Number.isFinite(lon)) return null;
  let best = null;
  let bestDist = Infinity;
  for (const sat of SATELLITES) {
    const d = angularDistanceDeg(lon, sat.lon);
    if (d < bestDist) { best = sat; bestDist = d; }
  }
  return bestDist <= MAX_COVERAGE_DEG ? best : null;
}

/** 10-minute frame timestamps, newest first, rounded down from `now`. */
export function timeSlots(now = new Date(), count = MAX_SLOTS_BACK + 1) {
  const slot = new Date(now);
  slot.setUTCSeconds(0, 0);
  slot.setUTCMinutes(Math.floor(slot.getUTCMinutes() / SLOT_MINUTES) * SLOT_MINUTES);
  const slots = [];
  for (let i = 0; i < count; i++) {
    slots.push(new Date(slot.getTime() - i * SLOT_MINUTES * 60000)
      .toISOString().replace(/\.\d{3}Z$/, 'Z'));
  }
  return slots;
}

/** WMTS REST tile URL. GIBS orders tiles {z}/{y}/{x} (row before column). */
export function tileUrl(layer, time, z, x, y) {
  return `${GIBS_URL}/${layer}/default/${time}/${TILE_MATRIX_SET}/${z}/${y}/${x}.png`;
}

/**
 * Probe backwards from `now` (HEAD on the z0 tile) for the newest frame that
 * actually exists. Throws when no recent imagery is found.
 */
export async function findLatestImageryTime(layer, { signal, now, fetchFn } = {}) {
  const doFetch = fetchFn ?? fetch;
  for (const time of timeSlots(now)) {
    let res;
    try {
      res = await doFetch(tileUrl(layer, time, 0, 0, 0), { method: 'HEAD', signal });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      continue; // network hiccup — try an older frame
    }
    if (res.ok) return time;
  }
  throw new Error('no recent satellite imagery found');
}

/**
 * Build the Leaflet cloud layer for a longitude.
 * Returns { layer, satellite, time }. Throws when the region has no
 * geostationary coverage or no recent imagery exists.
 */
export async function createCloudLayer(L, longitude, { signal, now, fetchFn } = {}) {
  const sat = satelliteForLongitude(longitude);
  if (!sat) throw new Error('no geostationary satellite coverage for this region');
  const time = await findLatestImageryTime(sat.layer, { signal, now, fetchFn });
  const layer = L.tileLayer(tileUrl(sat.layer, time, '{z}', '{x}', '{y}'), {
    opacity: 0.45,
    maxNativeZoom: MAX_NATIVE_ZOOM,
    maxZoom: 19,
    attribution: `Clouds: NASA GIBS ${sat.id} (infrared)`,
  });
  return { layer, satellite: sat, time };
}
