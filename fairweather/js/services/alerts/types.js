/**
 * Regional alert provider interface.
 *
 * WHY THIS EXISTS: weather alerts are region-specific. The US uses NOAA/NWS
 * (api.weather.gov); Canada uses ECCC MSC GeoMet (api.weather.gc.ca); Australia
 * would use the Bureau of Meteorology; the UK would use the Met Office, etc.
 * Each region gets one AlertProvider subclass; the registry routes a location's
 * ISO country code to the right provider. Locations in unsupported regions get
 * the NullAlertProvider (no alerts, no errors).
 *
 * TO ADD A NEW REGION (e.g. Australia):
 *   1. Create js/services/alerts/bomProvider.js extending AlertProvider:
 *        id = 'bom'; countryCodes = ['AU'];
 *        implement fetchAlertsForPoint(lat, lon) -> NormalizedAlert[]
 *   2. Register it in registry.js: `new BomAlertProvider()`
 *   3. Add radar in js/services/radar/ if the region has a radar source.
 *   That's it — no UI changes needed anywhere.
 *
 * NormalizedAlert shape (all providers must produce this):
 * {
 *   id: string,                 // unique, stable across refreshes (dedupe notifications)
 *   event: string,              // e.g. "Winter Storm Warning"
 *   severity: 'Extreme'|'Severe'|'Moderate'|'Minor'|'Unknown',
 *   headline: string,
 *   description: string,
 *   instruction: string,        // may be ''
 *   areaDesc: string,           // affected area names
 *   senderName: string,         // issuing authority
 *   effective: string|null,     // ISO datetime
 *   expires: string|null,       // ISO datetime
 *   geometry: object|null,      // GeoJSON geometry (Polygon/MultiPolygon) for map display
 *   source: string,             // attribution line
 *   providerId: string,         // which provider produced this
 * }
 */

export class AlertProvider {
  constructor() {
    this.id = 'base';
    this.label = 'Base provider';
    /** ISO 3166-1 alpha-2 country codes this provider serves. */
    this.countryCodes = [];
  }

  /**
   * Fetch active alerts affecting the given point.
   * @param {number} lat @param {number} lon
   * @param {{signal?: AbortSignal, lang?: string}} [opts]
   * @returns {Promise<Array>} NormalizedAlert[]
   */
  async fetchAlertsForPoint(lat, lon, opts = {}) {
    throw new Error(`${this.id}: fetchAlertsForPoint() not implemented`);
  }
}

/** Fallback for regions with no alert provider: succeeds with zero alerts. */
export class NullAlertProvider extends AlertProvider {
  constructor() {
    super();
    this.id = 'none';
    this.label = 'No alert service for this region';
  }
  async fetchAlertsForPoint() { return []; }
}
