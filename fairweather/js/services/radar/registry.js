/**
 * Radar provider registry — routes a location's ISO country code to the
 * correct radar provider, falling back to RainViewer (global) when no
 * country-specific provider exists. Add new providers to the `providers` array.
 */

import { IemRadarProvider } from './iemProvider.js';
import { EcccRadarProvider } from './ecccProvider.js';
import { RainViewerRadarProvider } from './rainviewerProvider.js';

const providers = [
  new IemRadarProvider(),       // US
  new EcccRadarProvider(),      // CA
  // new BomRadarProvider(),    // AU — future: BOM radar WMS
];

const fallback = new RainViewerRadarProvider();

/**
 * @param {string} countryCode ISO 3166-1 alpha-2
 * @returns {RadarProvider}
 */
export function radarProviderFor(countryCode) {
  const code = (countryCode ?? '').toUpperCase();
  return providers.find((p) => p.countryCodes.includes(code)) ?? fallback;
}

export function registeredRadarProviders() {
  return [...providers, fallback];
}

export { fallback as globalRadarFallback };
