/**
 * Alert provider registry — routes a location's ISO country code to the
 * correct regional alert provider. Add new providers to the `providers` array.
 */

import { NullAlertProvider } from './types.js';
import { NwsAlertProvider } from './nwsProvider.js';
import { EcccAlertProvider } from './ecccProvider.js';
import { DwdAlertProvider } from './dwdProvider.js';

const providers = [
  new NwsAlertProvider(),   // US — NOAA/NWS api.weather.gov
  new EcccAlertProvider(),  // CA — ECCC MSC GeoMet api.weather.gc.ca
  new DwdAlertProvider(),   // DE — DWD GeoServer maps.dwd.de
  // new BomAlertProvider(), // AU — future: Bureau of Meteorology
  // new MetOfficeProvider(),// UK — future: Met Office warnings feed
];

const nullProvider = new NullAlertProvider();

/**
 * @param {string} countryCode ISO 3166-1 alpha-2, e.g. 'US', 'CA', 'AU'
 * @returns {AlertProvider}
 */
export function alertProviderFor(countryCode) {
  const code = (countryCode ?? '').toUpperCase();
  return providers.find((p) => p.countryCodes.includes(code)) ?? nullProvider;
}

/** List of registered providers (for settings/UI display). */
export function registeredAlertProviders() {
  return [...providers];
}
