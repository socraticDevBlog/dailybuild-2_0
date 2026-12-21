/**
 * US alert provider — NOAA/NWS api.weather.gov
 * Ported from fairweather/src/weather_client.cpp (fetchNwsAlerts/parseNwsAlerts).
 * CORS: verified `Access-Control-Allow-Origin: *`.
 */

import { AlertProvider } from './types.js';

const NWS_ALERTS_URL = 'https://api.weather.gov/alerts/active';

export class NwsAlertProvider extends AlertProvider {
  constructor() {
    super();
    this.id = 'nws';
    this.label = 'NOAA/NWS (United States)';
    this.countryCodes = ['US'];
  }

  async fetchAlertsForPoint(lat, lon, { signal } = {}) {
    const url = `${NWS_ALERTS_URL}?point=${lat.toFixed(4)},${lon.toFixed(4)}`;
    const res = await fetch(url, {
      signal,
      headers: { Accept: 'application/geo+json' },
    });
    if (!res.ok) throw new Error(`NWS alerts unavailable: HTTP ${res.status}`);
    return parseNwsAlerts(await res.json());
  }
}

/** Pure parser — unit-testable against fixtures. */
export function parseNwsAlerts(data) {
  const alerts = [];
  for (const feature of data.features ?? []) {
    const p = feature.properties ?? {};
    alerts.push({
      id: p.id ?? crypto.randomUUID(),
      event: p.event ?? 'Weather Alert',
      severity: p.severity ?? 'Unknown',
      headline: p.headline ?? '',
      description: p.description ?? '',
      instruction: p.instruction ?? '',
      areaDesc: p.areaDesc ?? '',
      senderName: p.senderName ?? 'NOAA/NWS',
      effective: p.effective ?? null,
      expires: p.expires ?? null,
      geometry: feature.geometry ?? null,
      source: 'NOAA National Weather Service (api.weather.gov)',
      providerId: 'nws',
    });
  }
  return alerts;
}
