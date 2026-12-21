# Fairweather Web

A web port of [Fairweather](../3rdparties/fairweather) (native C++/Qt desktop weather app), built as a dependency-free ES-module webapp. Global forecasts for anywhere on Earth, with **region-specific weather alerts and radar** routed through an extensible provider architecture.

**Currently implemented regions:**

| Region | Alerts | Radar |
|---|---|---|
| 🇺🇸 United States | NOAA/NWS (`api.weather.gov`) | IEM NEXRAD tiles |
| 🇨🇦 **Canada (new)** | **ECCC MSC GeoMet** (`api.weather.gc.ca`) | **ECCC GeoMet WMS** (`RADAR_1KM_RRAI`) |
| 🌍 Everywhere else (AU, UK, Africa, Middle East, Antarctica, …) | none (forecast still fully works) | RainViewer global fallback |

Forecasts, location search, and favorites work **worldwide** via Open-Meteo — verified live for Toronto, Sydney, London, Nairobi, Dubai, and McMurdo Station, Antarctica.

## License & attribution

This project is a **derivative work of [Fairweather](https://github.com/lord3nd3r/fairweather)** by **Kristopher Craig** — the original C++/Qt desktop application this web port is based on. The original project is licensed under the **MIT License** (Copyright (c) 2026 Kristopher Craig); the full license text and copyright notice are reproduced in [`LICENSE`](LICENSE) and retained in the ported source files and the generated `fairweather.html` bundle, as the MIT License requires. The ported logic in `js/core/`, `js/state.js`, and `js/services/openMeteo.js` remains under that license; new code written for this web port is also made available under the MIT License. If you distribute this project, keep the LICENSE file and these notices with it, and credit the original author.

## Run it — two ways

**Option A: double-click (no server at all).** Open **`fairweather.html`** directly in any browser — it's a fully self-contained single file (231 KB): all app code, styles, and Leaflet inlined, marker images embedded as data URIs. Works from `file://`. Rebuild it after any code change:

```bash
node tools/build_bundle.mjs        # or: npm run bundle
```

**Option B: serve the folder (dev mode, per-file editing).**

```bash
python3 -m http.server 8000     # or: npm start
# open http://localhost:8000
```

No build step, no npm dependencies, no frameworks — hand-written vanilla ES modules. Leaflet 1.9.4 is **vendored** in `vendor/leaflet/` (byte-identical to the SRI-pinned CDN original, hashes verified), so both modes work fully offline *except* the live weather data itself, which comes from the public APIs. Option B requires HTTP because browsers block ES module imports on `file://`; Option A is a classic script, so it doesn't.

## Test it

```bash
node --test tests/run_tests.mjs     # 16 unit tests: ported logic + parsers vs live fixtures
node tests/integration_smoke.mjs    # live network smoke test: CA / US / AU end-to-end
node tests/bundle_boot_test.mjs     # executes the entire single-file bundle in a vm (DOM stubbed)
```

## Architecture

```
index.html · css/app.css (3 themes ported from theme_manager.cpp)
fairweather.html               generated single-file bundle (double-click to run)
vendor/leaflet/                vendored Leaflet 1.9.4 (js, css, images) — no CDN
tools/build_bundle.mjs         dev-time bundler: ES modules → single classic script
js/
├── main.js                 bootstrap: tabs, locations, refresh loop, dialogs
├── state.js                settings persistence (localStorage, mirrors AppSettings)
├── core/                   pure logic ported 1:1 from the native app
│   ├── units.js            conversions, dew point, compass (weather_utils.cpp)
│   ├── weatherCodes.js     WMO code → description/category (weather_utils.cpp)
│   ├── moon.js             moon phase algorithm (weather_utils.cpp)
│   ├── narrative.js        plain-language forecasts, same thresholds (weather_utils.cpp)
│   └── geo.js              point-in-polygon ray casting (map_types.h)
├── services/
│   ├── openMeteo.js        global geocoding + forecast (weather_client.cpp)
│   ├── alerts/             ★ regional alert provider architecture
│   │   ├── types.js        AlertProvider interface + NormalizedAlert shape
│   │   ├── registry.js     country code → provider routing
│   │   ├── nwsProvider.js  US: api.weather.gov
│   │   └── ecccProvider.js CA: api.weather.gc.ca (bbox query + point-in-polygon)
│   └── radar/              ★ regional radar provider architecture
│       ├── types.js        RadarProvider interface
│       ├── registry.js     country code → provider, RainViewer fallback
│       ├── iemProvider.js  US: NEXRAD XYZ tiles
│       ├── ecccProvider.js CA: ECCC WMS (EPSG:3857, transparent PNG)
│       └── rainviewerProvider.js  global fallback
└── ui/                     overview · forecast · map · alerts views
tests/                      unit tests + live-captured fixtures + integration smoke
```

### The regional provider pattern (the key design)

All region-specific behavior lives behind two registries. **No UI code contains region conditionals** — `main.js` routes by country code in one line each:

```js
const provider = alertProviderFor(loc.countryCode);   // 'US'→NWS, 'CA'→ECCC, else→none
alerts = await provider.fetchAlertsForPoint(lat, lon);

const radar = radarProviderFor(loc.countryCode);       // 'US'→IEM, 'CA'→ECCC WMS, else→RainViewer
```

Every provider normalizes to a shared shape (`NormalizedAlert` for alerts; a Leaflet layer for radar), so views are provider-agnostic. The Locations tab shows each saved location's resolved alert + radar provider.

## Adding a new region (e.g. Australia)

1. **Alerts**: create `js/services/alerts/bomProvider.js`:
   ```js
   import { AlertProvider } from './types.js';
   export class BomAlertProvider extends AlertProvider {
     constructor() {
       super();
       this.id = 'bom';
       this.label = 'Bureau of Meteorology (Australia)';
       this.countryCodes = ['AU'];
     }
     async fetchAlertsForPoint(lat, lon, { signal } = {}) {
       // fetch BOM warning feed, return NormalizedAlert[] (see types.js for shape)
     }
   }
   ```
2. **Register it**: add `new BomAlertProvider()` to the `providers` array in `js/services/alerts/registry.js`.
3. **Radar** (optional): same pattern in `js/services/radar/` — subclass `RadarProvider`, implement `createLayer(L)`, register in the radar registry.
4. **Test**: add fixture-based parser tests in `tests/run_tests.mjs` and a region entry in `tests/integration_smoke.mjs`.

No changes to `main.js` or any view are needed. The same steps apply for the UK (Met Office), or per-country African/Middle Eastern sources.

### Verified data sources (all free, no API key, CORS-checked 2025-12-20)

| Source | Endpoint | CORS |
|---|---|---|
| Open-Meteo forecast/geocoding | `api.open-meteo.com`, `geocoding-api.open-meteo.com` | `*` |
| NWS alerts (US) | `api.weather.gov/alerts/active?point=…` | `*` |
| ECCC alerts (CA) | `api.weather.gc.ca/collections/weather-alerts/items` (OGC Features, GeoJSON, bbox filter) | `*` |
| ECCC radar (CA) | `geo.weather.gc.ca/geomet` WMS `RADAR_1KM_RRAI`, EPSG:3857 | images via `<img>` (no CORS needed) |
| IEM NEXRAD (US) | `mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/…` | `*` |
| RainViewer (global) | `api.rainviewer.com/public/weather-maps.json` + tiles | `*` |
| OpenStreetMap base | `tile.openstreetmap.org` | images via `<img>` |
| River names (CA) | `api.weather.gc.ca/collections/hydrometric-stations/items` (OGC Features, GeoJSON, bbox ±0.3°, nearest station wins) | `*` verified live. Real gauging-station names, e.g. "SAINT-LAURENT (FLEUVE) A LA VILLE DE QUEBEC". Tried first for every location; empty outside Canada |
| River names (global fallback) | Overpass API: `overpass.openstreetmap.fr` first (verified live: global coverage, valid JSON), then `overpass-api.de` (+ `z.`/`lz4.`), `overpass.kumi.systems`, `overpass.private.coffee`, `overpass.nchc.org.tw` | `*` verified on openstreetmap.fr and osm.ch; several public instances answer HTML error pages or are unreachable from some networks. Two radius tiers (8 km, then 25 km if empty). Results cached 30 days in localStorage |

## Security & privacy notes

- **XSS discipline**: all dynamic text from external APIs is rendered via `textContent` or HTML-escaped; popup content is built as DOM elements; external link URLs are scheme-validated (`http`/`https` only) by `safeExternalUrl()` in `js/ui/map.js`. Shared helper: `mutedNote()` in `js/ui/dom.js`. Regression tests: `tests/security_test.mjs`.
- **Content-Security-Policy**: `_headers` files (repo root and `public/`) define a CSP for Netlify deploys — strict `script-src 'self'` for the multi-file app, relaxed `'unsafe-inline'` only for the standalone single-file bundle (which inlines all scripts/styles — documented tradeoff). `connect-src` is an explicit allowlist of every API host; `img-src` allows `https:` broadly because tile hosts are partly data-driven (RainViewer metadata). Only the `_headers` file inside the Netlify publish directory takes effect. **Validate after deploying**: check the browser console for CSP violations and adjust the allowlist if a provider is missing.
- **NASA API key** (Mars weather, optional): stored in browser `localStorage` and therefore readable by any JavaScript running on the same origin. Use a free, low-privilege key from api.nasa.gov; for stronger credential protection, proxy the request through a backend.
- **Geolocation privacy**: on first visit the browser may share your coordinates with third parties — BigDataCloud (reverse geocoding) and the regional weather/alert providers (Open-Meteo, NWS, ECCC, DWD) receive the location to serve forecast/alerts/radar. Denying the permission falls back to manual location search, which remains fully functional.
- **No secrets in the repo**: the only API key in code is NASA's public `DEMO_KEY`; user keys never leave the browser except to api.nasa.gov.

## Scope & known limitations

- **In scope (this increment)**: global search/forecast/favorites/units/themes, interactive map with region-aware radar, US + Canada alerts with map polygons, click-to-inspect, alert banner, desktop notifications, auto-refresh.
- **Not yet ported from the native app**: severe-weather trackers (SPC/WPC/NHC), hourly radar animation loop, daily CSV logging, system tray (no web equivalent — see the feasibility analysis in `FAIRWEATHER_KNOWLEDGE_BASE.md`).
- **Africa / Middle East / Antarctica**: no unified free alert sources exist; forecasts work everywhere today. Add per-country providers as needed using the pattern above. Antarctica has no alert/radar services at all — forecast-only.
- ECCC's API can be slow/rate-limited at times; alert fetch failures degrade gracefully (forecast still renders, alert tab shows none).

## Relationship to the native app

Core logic modules in `js/core/` are 1:1 ports of `fairweather/src/weather_utils.cpp` and `map_types.h` — same formulas, same thresholds, same test vectors (the native test cases were replicated in `tests/run_tests.mjs`). See `../3rdparties/fairweather` for the original and `FAIRWEATHER_KNOWLEDGE_BASE.md` for the full extracted knowledge base.
