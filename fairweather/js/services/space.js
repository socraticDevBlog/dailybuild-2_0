/**
 * Extraterrestrial data — real sources only, honestly labeled.
 *
 * Mars: NASA InSight lander weather (APSS instrument, Elysium Planitia).
 *   Endpoint: https://api.nasa.gov/insight_weather/?feedtype=json&ver=1.0&api_key=...
 *   Verified live (2026-12-20): HTTP 200, CORS `Access-Control-Allow-Origin: *`.
 *   Per-sol measurements: AT (air temp °C av/mn/mx), PRE (pressure Pa),
 *   HWS (wind speed m/s), WD (wind direction, most_common compass point),
 *   Season, First_UTC/Last_UTC. HISTORICAL — the InSight mission ended
 *   December 2022; the feed is frozen at the final sols. Requires an
 *   api_key (DEMO_KEY works, rate-limited; free keys at api.nasa.gov).
 *
 * Moon: no atmosphere → no weather. Phase/illumination comes from the
 *   local astronomical calculation in core/moon.js (no network needed).
 */

const INSIGHT_URL = 'https://api.nasa.gov/insight_weather/';

/**
 * Pure parser — unit-testable against fixtures.
 * Maps the sol-keyed InSight response to a normalized shape, newest sol first:
 * { sols: [{ sol, firstUtc, lastUtc, season, tempC: {av,mn,mx} | null,
 *            pressurePa: {av,mn,mx} | null, windMs: {av,mn,mx} | null,
 *            windDir: string | null }] }
 */
export function parseMarsWeather(data) {
  if (!data || typeof data !== 'object') throw new Error('Could not parse Mars weather response.');
  const solKeys = Array.isArray(data.sol_keys) ? data.sol_keys : Object.keys(data).filter((k) => /^\d+$/.test(k));
  const sols = [];
  for (const key of [...solKeys].sort((a, b) => Number(b) - Number(a))) {
    const s = data[key];
    if (!s || typeof s !== 'object') continue;
    sols.push({
      sol: key,
      firstUtc: s.First_UTC ?? null,
      lastUtc: s.Last_UTC ?? null,
      season: s.Season ?? '',
      tempC: s.AT ? { av: s.AT.av ?? null, mn: s.AT.mn ?? null, mx: s.AT.mx ?? null } : null,
      pressurePa: s.PRE ? { av: s.PRE.av ?? null, mn: s.PRE.mn ?? null, mx: s.PRE.mx ?? null } : null,
      windMs: s.HWS ? { av: s.HWS.av ?? null, mn: s.HWS.mn ?? null, mx: s.HWS.mx ?? null } : null,
      windDir: s.WD?.most_common?.compass_point ?? null,
    });
  }
  if (!sols.length) throw new Error('No Mars sols in response.');
  return { sols };
}

/**
 * Fetch Mars weather from the NASA InSight API.
 * @param {string} apiKey NASA API key — 'DEMO_KEY' works but is rate-limited
 * @param {{signal?: AbortSignal, fetchFn?: Function}} [opts]
 */
export async function fetchMarsWeather(apiKey = 'DEMO_KEY', { signal, fetchFn } = {}) {
  const doFetch = fetchFn ?? fetch;
  const url = new URL(INSIGHT_URL);
  url.search = new URLSearchParams({
    feedtype: 'json',
    ver: '1.0',
    api_key: apiKey || 'DEMO_KEY',
  });
  const res = await doFetch(url, { signal });
  if (res.status === 403) {
    throw new Error('NASA API key missing or invalid — add your own key in Preferences (free at api.nasa.gov).');
  }
  if (res.status === 429) {
    throw new Error('NASA API rate limit reached (DEMO_KEY is shared per IP) — add your own key in Preferences.');
  }
  if (!res.ok) throw new Error(`Mars weather unavailable: HTTP ${res.status}`);
  return parseMarsWeather(await res.json());
}
