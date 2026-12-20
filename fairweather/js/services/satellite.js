/**
 * Cloud overlay — NASA GIBS geostationary Clean Infrared imagery.
 * Bright/cold areas are high cloud tops: the storm clouds where rain and
 * snow form. Rendered under the radar layer so both are visible together.
 *
 * Also provides additional GIBS tile overlays (precipitation rate, snow
 * cover) via GIBS_OVERLAYS / createGibsOverlayLayer().
 *
 * Keyless, CORS: verified `Access-Control-Allow-Origin: *`.
 * Frames every 10 min (clouds) / 30 min (IMERG precipitation) / daily (snow);
 * imagery lags real time (probed backwards in parallel); max native zoom 6-8.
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

/** Frame timestamps, newest first, rounded down from `now` (default 10-min slots). */
export function timeSlots(now = new Date(), count = MAX_SLOTS_BACK + 1, slotMinutes = SLOT_MINUTES) {
  const slot = new Date(now);
  slot.setUTCSeconds(0, 0);
  slot.setUTCMinutes(Math.floor(slot.getUTCMinutes() / slotMinutes) * slotMinutes);
  const slots = [];
  for (let i = 0; i < count; i++) {
    slots.push(new Date(slot.getTime() - i * slotMinutes * 60000)
      .toISOString().replace(/\.\d{3}Z$/, 'Z'));
  }
  return slots;
}

/** Daily frame dates (YYYY-MM-DD), newest first — for daily GIBS layers (snow cover). */
export function dateSlots(now = new Date(), count = 21) {
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const slots = [];
  for (let i = 0; i < count; i++) {
    slots.push(new Date(day - i * 86400000).toISOString().slice(0, 10));
  }
  return slots;
}

/** WMTS REST tile URL. GIBS orders tiles {z}/{y}/{x} (row before column). */
export function tileUrl(layer, time, z, x, y) {
  return `${GIBS_URL}/${layer}/default/${time}/${TILE_MATRIX_SET}/${z}/${y}/${x}.png`;
}

/**
 * Probe candidate frames in parallel (HEAD on the z0 tile) and return the
 * newest that actually exists. Throws when no recent imagery is found.
 * Options: slotMinutes (frame cadence), maxSlotsBack (probe depth),
 * dateOnly (daily layers use YYYY-MM-DD frames).
 */
export async function findLatestImageryTime(layer, {
  signal, now, fetchFn,
  slotMinutes = SLOT_MINUTES,
  maxSlotsBack = MAX_SLOTS_BACK,
  dateOnly = false,
} = {}) {
  const doFetch = fetchFn ?? fetch;
  const slots = dateOnly
    ? dateSlots(now, maxSlotsBack + 1)
    : timeSlots(now, maxSlotsBack + 1, slotMinutes);
  const results = await Promise.all(slots.map(async (time) => {
    try {
      const res = await doFetch(tileUrl(layer, time, 0, 0, 0), { method: 'HEAD', signal });
      return res.ok ? time : null;
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      return null; // network hiccup — other probes may still succeed
    }
  }));
  const found = results.find((t) => t !== null); // slots are newest-first
  if (!found) throw new Error('no recent satellite imagery found');
  return found;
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

/**
 * Additional global GIBS tile overlays (polar-orbiting, no satellite
 * routing needed). IMERG precipitation lags several hours; MODIS snow
 * cover is a daily product.
 */
export const GIBS_OVERLAYS = Object.freeze({
  precip: {
    layer: 'IMERG_Precipitation_Rate_30min',
    slotMinutes: 30,
    maxSlotsBack: 23,       // probe up to 12 h back (IMERG latency ~6 h)
    maxNativeZoom: 6,
    label: 'Precipitation rate',
  },
  snow: {
    layer: 'MODIS_Terra_NDSI_Snow_Cover',
    dateOnly: true,
    maxSlotsBack: 20,       // probe up to 3 weeks back (daily product)
    maxNativeZoom: 8,
    label: 'Snow cover',
  },
});

/**
 * Build a Leaflet tile layer for a GIBS_OVERLAYS key ('precip' | 'snow').
 * Returns { layer, time, label }. Throws on unknown key or no recent imagery.
 */
export async function createGibsOverlayLayer(L, key, { signal, now, fetchFn } = {}) {
  const cfg = GIBS_OVERLAYS[key];
  if (!cfg) throw new Error(`unknown GIBS overlay: ${key}`);
  const time = await findLatestImageryTime(cfg.layer, {
    signal, now, fetchFn,
    slotMinutes: cfg.slotMinutes ?? SLOT_MINUTES,
    maxSlotsBack: cfg.maxSlotsBack ?? MAX_SLOTS_BACK,
    dateOnly: cfg.dateOnly ?? false,
  });
  const layer = L.tileLayer(tileUrl(cfg.layer, time, '{z}', '{x}', '{y}'), {
    opacity: 0.55,
    maxNativeZoom: cfg.maxNativeZoom ?? MAX_NATIVE_ZOOM,
    maxZoom: 19,
    attribution: `NASA GIBS ${cfg.label}`,
  });
  return { layer, time, label: cfg.label };
}
