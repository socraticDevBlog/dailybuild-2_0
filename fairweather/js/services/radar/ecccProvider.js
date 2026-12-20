/**
 * Canada radar — ECCC MSC GeoMet WMS, layer RADAR_1KM_RRAI (1 km rain composite).
 *
 * Verified live (2025-12-20): GetMap over Toronto returns a transparent PNG.
 * The service natively supports EPSG:3857 (Web Mercator), so Leaflet's
 * L.tileLayer.wms works directly with the default CRS.
 * WMS images are loaded via <img> tags — no CORS needed for display.
 */

import { RadarProvider } from './types.js';

export const ECCC_WMS_URL = 'https://geo.weather.gc.ca/geomet';
export const ECCC_RADAR_LAYER = 'RADAR_1KM_RRAI';

export class EcccRadarProvider extends RadarProvider {
  constructor() {
    super();
    this.id = 'eccc-wms';
    this.label = 'ECCC Radar (WMS) — Canada';
    this.countryCodes = ['CA'];
  }

  createLayer(L) {
    return L.tileLayer.wms(ECCC_WMS_URL, {
      layers: ECCC_RADAR_LAYER,
      format: 'image/png',
      transparent: true,
      version: '1.3.0',
      opacity: 0.65,
      attribution: 'Radar: Environment and Climate Change Canada (MSC GeoMet)',
    });
  }
}
