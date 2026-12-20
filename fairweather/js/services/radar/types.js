/**
 * Regional radar provider interface.
 *
 * Like alerts, radar coverage is region-specific:
 *   - US:      IEM NEXRAD composite tiles (XYZ)
 *   - Canada:  ECCC GeoMet WMS (RADAR_1KM_RRAI)
 *   - Global:  RainViewer (fallback for everywhere else)
 *
 * TO ADD A NEW REGION: subclass RadarProvider, set countryCodes, implement
 * createLayer(L) returning a Leaflet layer, register in registry.js.
 *
 * createLayer receives the global `L` (Leaflet) object so this module stays
 * testable in Node (no Leaflet import needed at module load time).
 */

export class RadarProvider {
  constructor() {
    this.id = 'base';
    this.label = 'Base radar';
    /** ISO country codes; empty array = global fallback provider. */
    this.countryCodes = [];
    /** True for the provider used when no country-specific provider matches. */
    this.isFallback = false;
  }

  /**
   * @param {object} L Leaflet global
   * @returns {L.Layer} a Leaflet layer (not yet added to the map)
   */
  createLayer(L) {
    throw new Error(`${this.id}: createLayer() not implemented`);
  }
}
