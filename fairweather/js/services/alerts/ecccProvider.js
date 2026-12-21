/**
 * Canada alert provider — Environment and Climate Change Canada (ECCC)
 * MSC GeoMet OGC API - Features, collection `weather-alerts`.
 *
 * Verified live (2025-12-20):
 *   - Endpoint: https://api.weather.gc.ca/collections/weather-alerts/items?f=json
 *   - CORS: Access-Control-Allow-Origin: *
 *   - GeoJSON FeatureCollection, Polygon/MultiPolygon geometries
 *   - Bilingual properties (alert_name_en/fr, alert_text_en/fr, ...)
 *   - bbox filter supported; 574 active alerts nationwide at time of testing
 *
 * Strategy: query a bbox around the location (any polygon containing the point
 * necessarily intersects a bbox containing the point), then keep only alerts
 * whose geometry actually contains the point (point-in-polygon, same algorithm
 * as the native app) and that are not ended/expired.
 */

import { AlertProvider } from './types.js';
import { bboxAround, pointInGeometry } from '../../core/geo.js';

const ECCC_ALERTS_URL = 'https://api.weather.gc.ca/collections/weather-alerts/items';

/** Map ECCC alert_type/risk colour to the normalized severity scale. */
function ecccSeverity(props) {
  const risk = (props.risk_colour_en ?? '').toLowerCase();
  if (risk === 'red') return 'Extreme';
  if (risk === 'orange') return 'Severe';
  if (risk === 'yellow') return 'Moderate';
  switch ((props.alert_type ?? '').toLowerCase()) {
    case 'warning': return 'Severe';
    case 'watch': return 'Moderate';
    case 'statement':
    case 'advisory':
    case 'information': return 'Minor';
    default: return 'Unknown';
  }
}

export class EcccAlertProvider extends AlertProvider {
  constructor() {
    super();
    this.id = 'eccc';
    this.label = 'Environment and Climate Change Canada';
    this.countryCodes = ['CA'];
  }

  async fetchAlertsForPoint(lat, lon, { signal, lang = 'en' } = {}) {
    const [minLon, minLat, maxLon, maxLat] = bboxAround(lat, lon, 2);
    const url = new URL(ECCC_ALERTS_URL);
    url.search = new URLSearchParams({
      f: 'json',
      bbox: `${minLon},${minLat},${maxLon},${maxLat}`,
      limit: '500',
    });
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`ECCC alerts unavailable: HTTP ${res.status}`);
    return parseEcccAlerts(await res.json(), lat, lon, new Date(), lang);
  }
}

/**
 * Pure parser — unit-testable against fixtures.
 * @param {object} data GeoJSON FeatureCollection from ECCC
 * @param {number} lat @param {number} lon point to test containment for
 * @param {Date} now reference time for expiry filtering
 * @param {'en'|'fr'} lang language for text fields
 */
export function parseEcccAlerts(data, lat, lon, now = new Date(), lang = 'en') {
  const suffix = lang === 'fr' ? '_fr' : '_en';
  const alerts = [];
  for (const feature of data.features ?? []) {
    const p = feature.properties ?? {};

    // Skip ended/cancelled alerts and expired ones.
    const status = (p[`status${suffix}`] ?? p.status_en ?? '').toLowerCase();
    if (status === 'ended' || status === 'cancelled' || status === 'canceled') continue;
    const expires = p.expiration_datetime ?? p.event_end_datetime ?? null;
    if (expires && new Date(expires) <= now) continue;

    // Keep only alerts whose area actually contains the location.
    if (!pointInGeometry(lon, lat, feature.geometry)) continue;

    const areaName = p[`feature_name${suffix}`] ?? p.feature_name_en ?? '';
    alerts.push({
      id: `eccc-${p.alert_code ?? 'X'}-${p.feature_id ?? areaName}-${p.publication_datetime ?? ''}`,
      event: capitalize(p[`alert_name${suffix}`] ?? p.alert_name_en ?? 'Weather alert'),
      severity: ecccSeverity(p),
      headline: `${capitalize(p[`alert_short_name${suffix}`] ?? p.alert_short_name_en ?? 'Alert')} — ${areaName}`,
      description: p[`alert_text${suffix}`] ?? p.alert_text_en ?? '',
      instruction: '',
      areaDesc: [areaName, p.province].filter(Boolean).join(', '),
      senderName: 'Environment and Climate Change Canada',
      effective: p.publication_datetime ?? null,
      expires,
      geometry: feature.geometry ?? null,
      source: 'Environment and Climate Change Canada (MSC GeoMet)',
      providerId: 'eccc',
    });
  }
  return alerts;
}

function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
