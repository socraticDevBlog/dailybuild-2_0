/**
 * Global radar fallback — RainViewer.
 * Used for any location not covered by a country-specific provider.
 * Same role as in the native app ("RainViewer radar tiles for locations
 * outside the US"). CORS: verified `Access-Control-Allow-Origin: *`.
 *
 * Tile URL pattern: https://{host}{path}/256/{z}/{x}/{y}/{color}/{options}.png
 *   color 2 = "Universal Blue"; options 1_1 = smooth + snow enabled.
 */

import { RadarProvider } from './types.js';

const METADATA_URL = 'https://api.rainviewer.com/public/weather-maps.json';

export class RainViewerRadarProvider extends RadarProvider {
  constructor() {
    super();
    this.id = 'rainviewer';
    this.label = 'RainViewer — Global';
    this.countryCodes = [];
    this.isFallback = true;
  }

  /** Fetch latest radar frame metadata (host + path). */
  async fetchMetadata(signal) {
    const res = await fetch(METADATA_URL, { signal });
    if (!res.ok) throw new Error(`RainViewer metadata unavailable: HTTP ${res.status}`);
    const data = await res.json();
    const past = data.radar?.past ?? [];
    if (!past.length) throw new Error('RainViewer returned no radar frames.');
    const latest = past[past.length - 1];
    return { host: data.host, path: latest.path };
  }

  createLayer(L) {
    // Layer is created asynchronously by the map view after fetchMetadata().
    throw new Error('RainViewerRadarProvider requires async creation — use createLayerAsync()');
  }

  async createLayerAsync(L, signal) {
    const { host, path } = await this.fetchMetadata(signal);
    return L.tileLayer(`https://${host}${path}/256/{z}/{x}/{y}/2/1_1.png`, {
      opacity: 0.65,
      attribution: 'Radar: RainViewer',
      maxZoom: 12,
    });
  }
}
