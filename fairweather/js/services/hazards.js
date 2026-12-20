/**
 * Natural hazards — NASA EONET (wildfires, severe storms, volcanoes,
 * icebergs, floods) + USGS earthquake feed. Both keyless GeoJSON/JSON
 * with CORS: verified `Access-Control-Allow-Origin: *`.
 *
 * EONET: https://eonet.gsfc.nasa.gov/api/v3/events?status=open
 * USGS:  https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson
 *
 * Normalized hazard shape:
 * { id, title, category, lat, lon, time (epoch ms), magnitude, magnitudeUnit,
 *   url, source }
 */

const EONET_URL = 'https://eonet.gsfc.nasa.gov/api/v3/events';
const USGS_URL = 'https://earthquake.usgs.gov/fdsnws/event/1/query';

/** Great-circle distance in km (haversine). */
export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Pure parser — unit-testable against fixtures. */
export function parseEonet(data) {
  const events = [];
  for (const e of data.events ?? []) {
    // Use the most recent geometry entry for the event.
    const geometries = [...(e.geometry ?? [])]
      .sort((a, b) => new Date(b.date) - new Date(a.date));
    const g = geometries[0];
    if (!g) continue;
    let lon, lat;
    if (g.type === 'Point' && Array.isArray(g.coordinates)) {
      [lon, lat] = g.coordinates;
    } else if (g.type === 'Polygon' && Array.isArray(g.coordinates?.[0])) {
      // Approximate polygon events by the centroid of the outer ring.
      const ring = g.coordinates[0];
      lon = ring.reduce((s, c) => s + c[0], 0) / ring.length;
      lat = ring.reduce((s, c) => s + c[1], 0) / ring.length;
    } else {
      continue;
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    events.push({
      id: e.id ?? `eonet-${events.length}`,
      title: e.title ?? 'Natural event',
      category: e.categories?.[0]?.title ?? '',
      lat, lon,
      time: new Date(g.date).getTime() || 0,
      magnitude: g.magnitudeValue ?? null,
      magnitudeUnit: g.magnitudeUnit ?? '',
      url: e.link ?? e.sources?.[0]?.url ?? '',
      source: 'NASA EONET',
    });
  }
  return events;
}

/** Pure parser — unit-testable against fixtures. */
export function parseUsgs(data) {
  return (data.features ?? [])
    .map((f) => ({
      id: f.id ?? '',
      title: f.properties?.place ?? 'Earthquake',
      category: 'Earthquake',
      lat: f.geometry?.coordinates?.[1],
      lon: f.geometry?.coordinates?.[0],
      time: f.properties?.time ?? 0,
      magnitude: f.properties?.mag ?? null,
      magnitudeUnit: 'M',
      url: f.properties?.url ?? '',
      source: 'USGS',
    }))
    .filter((h) => Number.isFinite(h.lat) && Number.isFinite(h.lon));
}

async function fetchEonet(doFetch, signal) {
  const url = new URL(EONET_URL);
  url.search = new URLSearchParams({ status: 'open', limit: '200' });
  const res = await doFetch(url, { signal });
  if (!res.ok) throw new Error(`EONET unavailable: HTTP ${res.status}`);
  return parseEonet(await res.json());
}

async function fetchUsgs(lat, lon, doFetch, signal) {
  const url = new URL(USGS_URL);
  const d = 10; // degrees — roughly 1000 km bbox around the location
  url.search = new URLSearchParams({
    format: 'geojson',
    starttime: new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10),
    minmagnitude: '2.5',
    orderby: 'time',
    limit: '200',
    minlatitude: String(lat - d),
    maxlatitude: String(lat + d),
    minlongitude: String(lon - d),
    maxlongitude: String(lon + d),
  });
  const res = await doFetch(url, { signal });
  if (!res.ok) throw new Error(`USGS unavailable: HTTP ${res.status}`);
  return parseUsgs(await res.json());
}

/**
 * Hazards near a location: EONET open events within ~1500 km (filtered
 * client-side — EONET has no bbox parameter) + USGS quakes (M2.5+, 7 days,
 * ~1000 km bbox). Each source fails independently; newest first.
 */
export async function fetchHazards(lat, lon, { signal, fetchFn, eonetRadiusKm = 1500 } = {}) {
  const doFetch = fetchFn ?? fetch;
  const [eonet, usgs] = await Promise.allSettled([
    fetchEonet(doFetch, signal),
    fetchUsgs(lat, lon, doFetch, signal),
  ]);
  const out = [];
  if (eonet.status === 'fulfilled') {
    out.push(...eonet.value.filter((h) => distanceKm(h.lat, h.lon, lat, lon) <= eonetRadiusKm));
  }
  if (usgs.status === 'fulfilled') out.push(...usgs.value);
  return out.sort((a, b) => b.time - a.time);
}
