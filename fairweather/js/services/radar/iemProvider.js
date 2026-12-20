/**
 * US radar — Iowa Environmental Mesonet NEXRAD composite (XYZ tiles).
 * Same tile source as the native app (nexrad-n0q-900913).
 * CORS: verified `Access-Control-Allow-Origin: *`.
 */

import { RadarProvider } from './types.js';

export class IemRadarProvider extends RadarProvider {
  constructor() {
    super();
    this.id = 'iem-nexrad';
    this.label = 'NEXRAD (IEM) — US';
    this.countryCodes = ['US'];
  }

  createLayer(L) {
    return L.tileLayer(
      'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png',
      {
        opacity: 0.65,
        attribution: 'Radar: Iowa Environmental Mesonet / NOAA NEXRAD',
        maxZoom: 12,
      },
    );
  }
}
