/**
 * Germany alert provider — Deutscher Wetterdienst (DWD).
 * GeoServer WFS 2.0, layer `dwd:Autowarn_Analyse` (current warnings/analysis).
 *
 * Verified live (2026-12-20, keyless, CORS: Access-Control-Allow-Origin: *):
 *   - Endpoint: https://maps.dwd.de/geoserver/wfs
 *   - Query: service=WFS&version=2.0.0&request=GetFeature
 *     &typeNames=dwd:Autowarn_Analyse&outputFormat=application/json
 *     &srsName=EPSG:4326&bbox=<minLat>,<minLon>,<maxLat>,<maxLon>,EPSG:4326
 *   - CRITICAL: WFS 2.0 with srsName=EPSG:4326 uses LAT,LON axis order — both
 *     in the bbox parameter AND in returned geometry coordinate pairs ([lat, lon]).
 *     We reorder the bbox (bboxAround returns [minLon,minLat,maxLon,maxLat]) and
 *     swap every geometry coordinate pair to [lon, lat] so results are valid
 *     GeoJSON for pointInGeometry and Leaflet.
 *   - Also exists: dwd:Autowarn_Vorhersage (forecast warnings) — not used in this MVP.
 *   - Properties: ID, ID_ALERT (stable string), SOURCE, CATEGORY, EVENT (numeric
 *     code), SEVERITY ('Minor'|'Moderate'|'Severe'|'Extreme'), EC_GROUP (German
 *     event name, e.g. 'Gewitter'), EC_AREA_COLOR, EFFECTIVE/ONSET/EXPIRES
 *     (ISO datetimes), SENDERNAME, HEADLINE. No long text description.
 *
 * Strategy (mirrors the ECCC provider): query a bbox around the location, then
 * keep only alerts whose (coordinate-swapped) geometry actually contains the
 * point and that have not expired.
 */

import { AlertProvider } from './types.js';
import { bboxAround, pointInGeometry } from '../../core/geo.js';

const DWD_WFS_URL = 'https://maps.dwd.de/geoserver/wfs';
const DWD_LAYER = 'dwd:Autowarn_Analyse';
const VALID_SEVERITIES = ['Extreme', 'Severe', 'Moderate', 'Minor'];

export class DwdAlertProvider extends AlertProvider {
  constructor() {
    super();
    this.id = 'dwd';
    this.label = 'Deutscher Wetterdienst (DWD)';
    this.countryCodes = ['DE'];
  }

  async fetchAlertsForPoint(lat, lon, { signal } = {}) {
    const [minLon, minLat, maxLon, maxLat] = bboxAround(lat, lon, 2);
    const url = new URL(DWD_WFS_URL);
    url.search = new URLSearchParams({
      service: 'WFS',
      version: '2.0.0',
      request: 'GetFeature',
      typeNames: DWD_LAYER,
      outputFormat: 'application/json',
      srsName: 'EPSG:4326',
      // WFS 2.0 + srsName=EPSG:4326 expects bbox in lat,lon axis order.
      bbox: `${minLat},${minLon},${maxLat},${maxLon},EPSG:4326`,
    });
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`DWD alerts unavailable: HTTP ${res.status}`);
    return parseDwdAlerts(await res.json(), lat, lon, new Date());
  }
}

/** Swap [lat, lon] -> [lon, lat] at any nesting depth (pair, ring, polygon, ...). */
function swapCoordinateOrder(coords) {
  if (typeof coords[0] === 'number') return [coords[1], coords[0]];
  return coords.map(swapCoordinateOrder);
}

/** Return a copy of the geometry with coordinate pairs swapped to [lon, lat]. */
function toLonLatGeometry(geometry) {
  if (!geometry || !geometry.coordinates) return null;
  return { type: geometry.type, coordinates: swapCoordinateOrder(geometry.coordinates) };
}

/**
 * Pure parser — unit-testable against fixtures.
 * @param {object} data GeoJSON FeatureCollection from DWD WFS (lat,lon axis order)
 * @param {number} lat @param {number} lon point to test containment for
 * @param {Date} now reference time for expiry filtering
 * @returns {Array} NormalizedAlert[]
 */
export function parseDwdAlerts(data, lat, lon, now = new Date()) {
  const alerts = [];
  for (const feature of data.features ?? []) {
    const p = feature.properties ?? {};

    // Skip expired alerts.
    const expires = p.EXPIRES ?? null;
    if (expires && new Date(expires) <= now) continue;

    // DWD returns [lat, lon] pairs; swap to [lon, lat] GeoJSON order, then
    // keep only alerts whose area actually contains the location.
    const geometry = toLonLatGeometry(feature.geometry);
    if (!pointInGeometry(lon, lat, geometry)) continue;

    const event = p.EC_GROUP || 'Weather alert';
    alerts.push({
      id: `dwd-${p.ID_ALERT ?? p.ID ?? 'X'}`,
      event,
      severity: VALID_SEVERITIES.includes(p.SEVERITY) ? p.SEVERITY : 'Unknown',
      headline: p.HEADLINE || event,
      description: '',
      instruction: '',
      areaDesc: p.SENDERNAME || '',
      senderName: 'Deutscher Wetterdienst (DWD)',
      effective: p.ONSET ?? p.EFFECTIVE ?? null,
      expires,
      geometry,
      source: 'DWD GeoServer (Autowarn_Analyse)',
      providerId: 'dwd',
    });
  }
  return alerts;
}
