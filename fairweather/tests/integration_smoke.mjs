/**
 * Integration smoke test — exercises the real services layer over the network
 * (Node 22 fetch), exactly as the browser app would:
 *   geocoding → forecast → regional alert provider → radar provider routing.
 * Run with: node tests/integration_smoke.mjs
 */

import assert from 'node:assert/strict';
import { searchLocations, fetchWeather } from '../js/services/openMeteo.js';
import { alertProviderFor } from '../js/services/alerts/registry.js';
import { radarProviderFor } from '../js/services/radar/registry.js';
import { fetchNearestRiver } from '../js/services/river.js';

const regions = [
  { name: 'Toronto', cc: 'CA', expectAlert: 'eccc', expectRadar: 'eccc-wms' },
  { name: 'Chicago', cc: 'US', expectAlert: 'nws', expectRadar: 'iem-nexrad' },
  { name: 'Sydney', cc: 'AU', expectAlert: 'none', expectRadar: 'rainviewer' },
];

let failures = 0;
for (const r of regions) {
  try {
    console.log(`\n=== ${r.name} (${r.cc})`);
    const locs = await searchLocations(r.name);
    assert.ok(locs.length > 0, 'geocoding returned results');
    const loc = locs.find((l) => l.countryCode === r.cc) ?? locs[0];
    console.log(`  geocoding: ${loc.displayName} [${loc.countryCode}]`);
    assert.equal(loc.countryCode, r.cc);

    const snap = await fetchWeather(loc);
    assert.equal(snap.current.valid, true);
    assert.equal(snap.daily.length, 7);
    console.log(`  forecast: ${snap.current.temperatureC}°C, ${snap.daily.length} days, tz ${snap.timezoneAbbrev}`);

    const alertProvider = alertProviderFor(loc.countryCode);
    assert.equal(alertProvider.id, r.expectAlert);
    const alerts = await alertProvider.fetchAlertsForPoint(loc.latitude, loc.longitude);
    console.log(`  alerts: provider=${alertProvider.id}, active=${alerts.length}` +
      (alerts[0] ? `, first="${alerts[0].event}" (${alerts[0].severity})` : ''));

    const radarProvider = radarProviderFor(loc.countryCode);
    assert.equal(radarProvider.id, r.expectRadar);
    console.log(`  radar: ${radarProvider.id} (${radarProvider.label})`);

    if (radarProvider.id === 'rainviewer') {
      const meta = await radarProvider.fetchMetadata();
      assert.ok(meta.host.includes('rainviewer.com'));
      console.log(`  rainviewer metadata: host=${meta.host} path=${meta.path}`);
    }

    if (r.cc === 'CA') {
      // Live river-name lookup — Canadian locations must resolve to a real
      // ECCC hydrometric station (keyless, CORS-enabled).
      const river = await fetchNearestRiver(loc.latitude, loc.longitude, { cache: false });
      assert.ok(river, 'a river name was found');
      assert.equal(river.source, 'eccc', 'Canadian river name comes from ECCC hydrometric stations');
      console.log(`  river: ${river.name} (~${Math.round(river.distanceKm)} km, station ${river.stationNumber})`);
    }
    console.log(`  PASS`);
  } catch (err) {
    failures++;
    console.log(`  FAIL: ${err.message}`);
  }
}

console.log(failures === 0 ? '\nALL REGIONS PASS' : `\n${failures} REGION(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
