# Fairweather — AI Agent Knowledge Base

> **Purpose**: This document extracts the features, business logic, architecture, and domain knowledge from the Fairweather project (`/Users/m/git/3rdparties/fairweather`) into a format optimized for AI agent consumption. Use this as the single source of truth when working on Fairweather-related tasks.

---

## 1. Project Overview

| Attribute | Value |
|---|---|
| **Name** | Fairweather |
| **Version** | 0.2.2 |
| **Type** | Native cross-platform desktop weather application |
| **Language** | C++17 |
| **Framework** | Qt 6 (Core, Gui, Widgets, Network, Test) |
| **Platforms** | Linux, macOS, Windows |
| **Build System** | CMake (≥3.16) |
| **License** | MIT |
| **API Keys Required** | None — all data sources are free/public |

### One-Liner
A native desktop weather client that aggregates free public weather data (Open-Meteo, NOAA/NWS, NHC, SPC, WPC, IEM, RainViewer) into a single Qt application with current conditions, forecasts, interactive radar maps, severe weather trackers, and system tray integration.

---

## 2. Core Features

### 2.1 Current Conditions & Hourly Forecast
- Live temperature, feels-like, humidity, dew point, wind speed/direction/gusts, barometric pressure, cloud cover, precipitation, UV index
- Next 12 hours displayed as horizontal scrollable cards
- Data source: Open-Meteo API (`api.open-meteo.com/v1/forecast`)

### 2.2 Location Management
- **Search**: City name or 5-digit US ZIP code worldwide
- **Geocoding**: Open-Meteo Geocoding API (`geocoding-api.open-meteo.com/v1/search`)
- **ZIP Fallback**: Zippopotam.us (`api.zippopotam.us/us/{zip}`) when Open-Meteo returns no results for US ZIPs
- **Favorites**: Up to 20 saved locations (`kMaxFavoriteLocations = 20`)
- **Default location**: Chicago, IL (60601) on first run
- **Browser geolocation**: on first visit (no saved settings), the web app asks the browser for the user's position (`navigator.geolocation`), reverse-geocodes it via BigDataCloud (`api.bigdatacloud.net/data/reverse-geocode-client`, keyless, CORS `*`) and uses it as the default location; falls back to Chicago if unsupported/denied/timeout. Requires a secure context (HTTPS or localhost). Detected country also sets the default units: Celsius everywhere except Fahrenheit countries (US + territories, BS, BZ, KY, PW, LR, MM).
- **Extras tab (web app)**: air quality (PM2.5/PM10/European+US AQI), marine (wave height/period/swell), and 7-day river discharge — Open-Meteo sibling APIs (`air-quality-api`, `marine-api`, `flood-api.open-meteo.com`), each failing independently
- **Space tab (web app)**: Mars weather from the real NASA InSight API (`api.nasa.gov/insight_weather`, keyless CORS `*`, api_key required — DEMO_KEY default, user key in Preferences; per-sol temp/pressure/wind/season, **historical** — mission ended Dec 2022); Moon phase/illumination from the local `core/moon.js` calculation, labeled "no atmosphere — no weather" (no fake data for bodies without weather)
- **All Locations tab**: Side-by-side comparison table of all saved locations

### 2.3 Multi-Day Forecast
- 7-day structured forecast table (Day, Conditions, High, Low, Precip %, Precip, Max Wind)
- Plain-language daily narrative summaries (auto-generated sentences)
- Multi-day plain-language summary paragraph

### 2.4 Unit Systems
| System | Temperature | Wind Speed | Pressure | Precipitation |
|---|---|---|---|---|
| **US** (default) | °F | mph | inHg | inches |
| **Metric** | °C | km/h | hPa | mm |

Instant switching via toolbar button. All internal storage is metric (Celsius, km/h, hPa, mm); conversion happens at display time.

### 2.5 Interactive Weather Map
- **Base Map**: OpenStreetMap tiles with local disk cache
- **Projection**: Web Mercator (EPSG:3857 / Slippy Map XYZ)
- **Controls**: Mouse-wheel zoom, click-drag pan, double-click zoom, `+`/`−`/Center/US Overview buttons
- **Default view**: US overview (center: 39.5°N, 96°W, zoom 5)

#### Map Layers
| Layer | Source | Description |
|---|---|---|
| **Radar (US)** | IEM NEXRAD (`mesonet.agron.iastate.edu`) | `nexrad-n0q-900913` tiles, 7-frame animated loop (past 50 min to live) |
| **Radar (International)** | RainViewer (`api.rainviewer.com`) | Global radar tiles for non-US locations |
| **Satellite** | IEM GOES-East | Visible 1km Web Mercator tiles, toggleable overlay |
| **Clouds (web app)** | NASA GIBS (`gibs.earthdata.nasa.gov`) | Geostationary Clean Infrared overlay (bright = cold cloud tops where rain/snow forms), **enabled by default**; GOES-East/West/Himawari picked by location longitude. The latest 3 published 10-min frames are probed in parallel (HEAD on z0 tile) and looped oldest→newest (~0.8 s/frame, hidden frames preloaded at opacity 0) so cloud direction/speed is visible; max native zoom 6, rendered under the radar layer (z 1 vs radar z 3). Keyless, CORS `*`. No coverage for Europe/Africa/Middle East (no Meteosat on GIBS) |
| **Precipitation / Snow overlays (web app)** | NASA GIBS | `IMERG_Precipitation_Rate_30min` (30-min frames, ~6 h latency, z 2) and `MODIS_Terra_NDSI_Snow_Cover` (daily, max native zoom 8); frames probed in parallel via HEAD on z0 |
| **Aurora oval (web app)** | NOAA SWPC (`services.swpc.noaa.gov/json/ovation_aurora_latest.json`) | OVATION Prime aurora probability grid (~1°, 0-360 longitudes normalized), rendered as circle markers near the active location (≥10% within 25°) |
| **Hazards (web app)** | USGS FDSN event API + NASA EONET | Earthquakes M2.5+ past 7 days in a ~10° bbox; EONET open events (wildfires/storms/volcanoes…) within 1500 km, circle markers with popups |
| **Alerts (DE, web app)** | DWD GeoServer (`maps.dwd.de/geoserver/wfs`) | `dwd:Autowarn_Analyse` WFS 2.0 GetFeature (JSON); lat,lon axis order swapped to GeoJSON; bbox + point-in-polygon + expiry filtering like ECCC |
| **Hurricane Tracker** | NHC (`nhc.noaa.gov`) | Active storms, forecast tracks, cones of uncertainty, watches/warnings, 7-day tropical outlooks |
| **Severe/Tornado Tracker** | SPC + NWS | Day 1 Categorical & Tornado Probability outlooks, active Tornado/Severe T-storm/Flash Flood/Extreme Wind polygons |
| **Ice/Winter Tracker** | WPC + NWS | Day 1 snow (≥4in) and ice (>0.25in) probability areas, Ice Storm/Winter Storm/Blizzard/Freezing Rain polygons |

- **Click-to-Inspect**: Click any polygon, outlook area, or storm marker to view details

### 2.6 US Weather Alerts
- **Source**: NWS API (`api.weather.gov/alerts/active?point={lat},{lon}`)
- **Trigger**: Only fetched for US locations (`location.isUS()`)
- **UI**: Alert banner (red, clickable → jumps to Alerts tab), dedicated Alerts tab, desktop notifications
- **Deduplication**: `m_notifiedAlertIds` set prevents duplicate notifications

### 2.7 Sun & Moon Astronomy
- Sunrise, sunset, daylight length (calculated from Open-Meteo daily data)
- Moon phase calculated locally using synodic month algorithm (reference: New Moon 2000-01-06 18:14 UTC, synodic month = 29.530588853 days)
- Rendered lunar disc showing current phase
- Days until full moon / new moon

### 2.8 System Tray Integration
- Dynamically rendered tray icon with condition art + live temperature badge
- Rich tooltip with current conditions
- Quick location switcher menu
- Close-to-tray support (configurable)
- Start minimized option

### 2.9 Daily Weather Logs
- Automatic CSV logging to `~/.local/share/fairweather/logs/YYYY-MM-DD.csv` (Linux) or platform equivalent
- Columns: `timestamp,location,condition,temperature,feels_like,humidity_pct,wind,pressure,precip,active_alerts`
- CSV injection protection via `csvEscapeField()` (guards against formula injection with `=`, `+`, `@`, `-` prefixes)
- Log viewer tab with reload and open-folder buttons

### 2.10 Themes
| Theme ID | Name | Description |
|---|---|---|
| `ClearSkyLight` | Clear Sky Light | Default light theme |
| `MidnightSlate` | Midnight Slate | Dark theme |
| `ClassicDesktop` | Classic Desktop | Traditional desktop appearance |

---

## 3. Architecture

### 3.1 High-Level Structure
```
┌─────────────────────────────────────────────────────────────┐
│                         main.cpp                            │
│                    (Entry point, CLI args)                  │
└─────────────────────────┬───────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────────┐
│                      MainWindow                             │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌───────────────┐  │
│  │ Overview │ │ Forecast │ │   All    │ │  Map/Radar/   │  │
│  │   Tab    │ │   Tab    │ │Locations │ │  Alerts/Log   │  │
│  └──────────┘ └──────────┘ └──────────┘ └───────────────┘  │
│         │              │              │              │      │
│         └──────────────┴──────────────┴──────────────┘      │
│                          │                                  │
│              ┌───────────┴───────────┐                      │
│              ▼                       ▼                      │
│     ┌─────────────────┐    ┌─────────────────┐             │
│     │  WeatherClient  │    │ TrackerClient   │             │
│     │  (Open-Meteo,   │    │  (NHC, SPC,     │             │
│     │   NWS, ZIP)     │    │   WPC, RainViewer│             │
│     └────────┬────────┘    └────────┬────────┘             │
│              │                      │                       │
│              └──────────┬───────────┘                       │
│                         ▼                                   │
│              ┌─────────────────┐                           │
│              │ WeatherMapWidget│                           │
│              │  (Tile rendering,│                          │
│              │   overlays)      │                          │
│              └─────────────────┘                           │
└─────────────────────────────────────────────────────────────┘
                          │
          ┌───────────────┼───────────────┐
          ▼               ▼               ▼
   ┌─────────────┐ ┌─────────────┐ ┌─────────────┐
   │SettingsMgr  │ │WeatherLogger│ │ThemeManager │
   │(JSON config)│ │ (CSV logs)  │ │(Stylesheets)│
   └─────────────┘ └─────────────┘ └─────────────┘
```

### 3.2 Core Library (`fairweather_core` static lib)
| File | Responsibility |
|---|---|
| `weather_types.h` | Data models: `Location`, `CurrentConditions`, `HourlyForecast`, `DailyForecast`, `WeatherAlert`, `MoonInfo`, `WeatherSnapshot`, `AppSettings`; constants (`kMaxFavoriteLocations`, `kAppVersion`, size limits) |
| `map_types.h` | Map models: `TrackerLayer`, `MapPolygon`, `MapOverlayFeature`, `HurricaneStorm`; Web Mercator projection math; point-in-polygon testing |
| `weather_utils.h/.cpp` | WMO weather code mapping, unit conversions, dew point calc, moon phase calc, plain-language forecast builders, security validators, CSV escaping, network size guards |
| `weather_icons.h/.cpp` | Procedural vector icon rendering (weather conditions, moon phases, app icon, tray icon) via QPainter |
| `weather_client.h/.cpp` | HTTP client for Open-Meteo (geocoding + forecast), NWS alerts, NWS radar station discovery, Zippopotam.us fallback; JSON parsers |
| `tracker_client.h/.cpp` | HTTP client for NHC hurricanes, SPC outlooks, WPC winter probabilities, NWS WWA polygons, RainViewer metadata; GeoJSON parsers |
| `weather_map_widget.h/.cpp` | Interactive map widget: tile fetching/caching, layer rendering, pan/zoom, click detection, radar animation loop |
| `settings_manager.h/.cpp` | JSON config persistence (`~/.config/fairweather/settings.json`); default settings; atomic saves via QSaveFile |
| `weather_logger.h/.cpp` | Daily CSV observation logging with header management and CSV injection protection |
| `theme_manager.h/.cpp` | Qt stylesheet generation for 3 themes |

### 3.3 Application Layer
| File | Responsibility |
|---|---|
| `main.cpp` | Entry point; CLI parsing (`--minimized`, `--tab`, `--map-view`, `--export-icons`) |
| `main_window.h/.cpp` | Main application window; 6 tabs; tray icon; auto-refresh timer; alert notifications; coordinates all clients |
| `location_dialog.h/.cpp` | Add/edit location dialog with search |
| `settings_dialog.h/.cpp` | Preferences dialog (units, theme, refresh interval, notifications, logging, tray behavior) |

---

## 4. Business Logic & Domain Rules

### 4.1 Data Models (Core Types)

#### Location
```cpp
struct Location {
    QString id;             // Generated: {name}_{lat}_{lon} (lowercase, spaces→underscores)
    QString name;           // City name
    QString admin1;         // State/region
    QString country;        // Country name
    QString countryCode;    // ISO 2-letter (e.g., "US")
    QString postalCode;     // Optional ZIP/postal
    QString timezone;       // IANA timezone
    double latitude;        // -90..90
    double longitude;       // -180..180
    QString radarStation;   // Optional NWS radar ID (e.g., "KLOT")

    bool isUS() const;      // countryCode == "US" (case-insensitive)
    bool isValid() const;   // name non-empty + valid coords + not (0,0)
};
```

#### WeatherSnapshot (aggregate root for a location's weather)
```cpp
struct WeatherSnapshot {
    Location location;
    CurrentConditions current;      // valid flag, temp, humidity, wind, pressure, etc.
    QVector<HourlyForecast> hourly; // Next hours
    QVector<DailyForecast> daily;   // 7 days
    QVector<WeatherAlert> alerts;   // NWS alerts (US only)
    QDateTime fetchedAt;
    QString timezoneAbbrev;
    QString errorMessage;

    bool hasData() const { return current.valid; }
};
```

#### AppSettings (persisted configuration)
```cpp
struct AppSettings {
    QVector<Location> locations;       // Max 20
    int activeLocationIndex = 0;
    UnitSystem units = UnitSystem::US; // US or Metric
    int refreshIntervalMinutes = 15;   // Bounded: 1..240
    ThemeId theme = ThemeId::ClearSkyLight;
    bool notificationsEnabled = true;
    bool dailyLoggingEnabled = true;
    bool closeToTray = true;
    bool startMinimized = false;
};
```

### 4.2 WMO Weather Code Mapping
The app uses WMO (World Meteorological Organization) weather interpretation codes from Open-Meteo:

| Code | Description | Category |
|---|---|---|
| 0 | Clear sky | Clear |
| 1 | Mainly clear | Clear |
| 2 | Partly cloudy | PartlyCloudy |
| 3 | Overcast | Overcast |
| 45, 48 | Fog | Fog |
| 51, 53, 55 | Drizzle (light/moderate/dense) | Drizzle |
| 56, 57 | Freezing drizzle | FreezingRain |
| 61, 63, 65 | Rain (slight/moderate/heavy) | Rain |
| 66, 67 | Freezing rain | FreezingRain |
| 71, 73, 75 | Snowfall (slight/moderate/heavy) | Snow |
| 77 | Snow grains | Snow |
| 80, 81, 82 | Rain showers | Showers |
| 85, 86 | Snow showers | Snow |
| 95 | Thunderstorm | Thunderstorm |
| 96, 99 | Thunderstorm with hail | Thunderstorm |

### 4.3 Unit Conversion Formulas
```
Fahrenheit = Celsius × 9/5 + 32
mph        = km/h × 0.6213711922
inHg       = hPa × 0.0295299831
inches     = mm / 25.4
DewPointC  = (b × γ) / (a - γ)  where γ = ln(RH/100) + (a × T)/(b + T)
             a = 17.625, b = 243.04 (Magnus formula)
```

### 4.4 Moon Phase Calculation
- **Reference epoch**: New Moon on 2000-01-06 18:14:00 UTC
- **Synodic month**: 29.530588853 days
- **Phase fraction**: `age / synodicMonth` (0..1)
- **Illumination**: `(1 - cos(2π × phase)) × 50` (0..100%)
- **Phase names**: New Moon (<0.03 or ≥0.97), Waxing Crescent (<0.22), First Quarter (<0.28), Waxing Gibbous (<0.47), Full Moon (<0.53), Waning Gibbous (<0.72), Last Quarter (<0.78), Waning Crescent (else)

### 4.5 Plain-Language Forecast Generation Rules
The `buildDayPlainForecast()` function generates natural-language sentences based on thresholds:

| Condition | Threshold | Output |
|---|---|---|
| Precipitation mention | `precipProbabilityMax >= 20` OR `precipitationSumMm >= 0.5` | "Chance of precipitation is X%..." |
| Dry day | Below precip thresholds | "Conditions should stay mostly dry." |
| Breezy | `windSpeedMaxKmh >= 30` | "Breezy, with winds up to X." |
| Moderate wind | `windSpeedMaxKmh >= 15` | "Winds around X." |
| Light wind | Below 15 km/h | "Light winds up to X." |
| High UV | `uvIndexMax >= 6.0` | "High UV index (X)." |

### 4.6 Compass Direction
16-point compass: N, NNE, NE, ENE, E, ESE, SE, SSE, S, SSW, SW, WSW, W, WNW, NW, NNW
- Formula: `floor((degrees + 11.25) / 22.5) % 16`

### 4.7 Web Mercator Projection
```
lonToTileX(lon, zoom) = (lon + 180) / 360 × 2^zoom
latToTileY(lat, zoom) = (1 - ln(tan(latRad) + 1/cos(latRad)) / π) / 2 × 2^zoom
Latitude clamped to ±85.05112878 (Web Mercator limit)
```

### 4.8 NHC Hurricane Bin Number → Map Layer Mapping
NHC storm bin numbers (AT1-AT5, EP1-EP5, CP1-CP5) map to NOAA MapServer layer IDs:
- **AT** (Atlantic): base = 7 + (index-1) × 26
- **EP** (East Pacific): base = 137 + (index-1) × 26
- **CP** (Central Pacific): base = 267 + (index-1) × 26
- Sub-layers: +0 = Forecast Track, +1 = Forecast Cone, +2 = Watch/Warning

---

## 5. Data Sources & API Endpoints

### 5.1 Weather Data
| Source | Endpoint | Used For |
|---|---|---|
| Open-Meteo Forecast | `https://api.open-meteo.com/v1/forecast` | Current conditions, hourly, 7-day daily, sunrise/sunset |
| Open-Meteo Geocoding | `https://geocoding-api.open-meteo.com/v1/search` | City name search (count=10, language=en) |
| Zippopotam.us | `https://api.zippopotam.us/us/{zip}` | US ZIP code fallback lookup |

### 5.2 US Government (NOAA/NWS)
| Source | Endpoint | Used For |
|---|---|---|
| NWS Alerts | `https://api.weather.gov/alerts/active?point={lat},{lon}` | Active weather alerts for US locations |
| NWS Points | `https://api.weather.gov/points/{lat},{lon}` | Radar station discovery |
| NHC Current Storms | `https://www.nhc.noaa.gov/CurrentStorms.json` | Active tropical cyclones |
| NHC Tropical Outlook | `https://mapservices.weather.noaa.gov/tropical/rest/services/tropical/NHC_tropical_weather/MapServer/3/query` | 7-day tropical weather outlook areas |
| NHC Storm Layers | `https://mapservices.weather.noaa.gov/tropical/rest/services/tropical/NHC_tropical_weather/MapServer/{layerId}/query` | Forecast track, cone, watches/warnings per storm |
| SPC Day 1 Categorical | `https://www.spc.noaa.gov/products/outlook/day1otlk_cat.nolyr.geojson` | Severe weather outlook categories |
| SPC Day 1 Tornado | `https://www.spc.noaa.gov/products/outlook/day1otlk_torn.nolyr.geojson` | Tornado probability outlook |
| NWS WWA (Severe) | `https://mapservices.weather.noaa.gov/eventdriven/rest/services/wwa/watch_warn_adv/MapServer/1/query` | Tornado/Severe T-storm/Flash Flood/Extreme Wind polygons |
| NWS WWA (Winter) | Same as above with winter product filter | Ice Storm/Winter Storm/Blizzard/Freezing Rain polygons |
| WPC Snow Probability | `https://mapservices.weather.noaa.gov/vector/rest/services/precip/wpc_prob_winter_precip/MapServer/1/query` | Day 1 snow ≥4in probability |
| WPC Ice Probability | Same service, layer 4 | Day 1 ice >0.25in probability |

### 5.3 Map Tiles & Imagery
| Source | Endpoint | Used For |
|---|---|---|
| OpenStreetMap | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Base map tiles |
| IEM NEXRAD | `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}` | US radar tiles (current + loop frames) |
| IEM GOES-East | `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/goes-east-vis-1km-900913/{z}/{x}/{y}` | Satellite visible imagery |
| RainViewer | `https://api.rainviewer.com/public/weather-maps.json` + tile host | International radar tiles |

### 5.4 Request Configuration
- **User-Agent**: `Fairweather/{version} (Linux Desktop Weather App)`
- **Redirect Policy**: `NoLessSafeRedirectPolicy` (HTTPS→HTTPS only)
- **Timeout**: 15s (WeatherClient), 20s (TrackerClient)
- **NWS Accept header**: `application/geo+json`

---

## 6. Security & Safety Rules

### 6.1 Response Size Limits
| Type | Max Bytes | Constant |
|---|---|---|
| JSON API responses | 5 MB | `kMaxJsonResponseBytes` |
| Map tile images | 2 MB | `kMaxTileResponseBytes` |
| Media/satellite images | 15 MB | `kMaxMediaResponseBytes` |

Enforced via `attachResponseSizeGuard()` (aborts on Content-Length or download progress exceeding limit) and `readBoundedReply()` (reads max+1 bytes, fails if exceeded).

### 6.2 URL Allowlisting
- **RainViewer hosts**: Only `tilecache.rainviewer.com` or `*.rainviewer.com` over HTTPS, port 443, no userinfo/query/fragment
- **RainViewer paths**: Max 128 chars, no `..` or `//`, regex `^/[A-Za-z0-9/_-]+$`
- **Media URLs**: Only `radar.weather.gov` and `cdn.star.nesdis.noaa.gov` over HTTPS

### 6.3 Input Validation
- **Coordinates**: Must be finite, lat ∈ [-90, 90], lon ∈ [-180, 180]
- **Radar station codes**: Regex `^[A-Za-z0-9]{3,5}$`, sanitized to uppercase
- **Location validity**: Name non-empty, valid coords, not (0,0)

### 6.4 CSV Injection Protection
`csvEscapeField()` prepends `'` to fields starting with `=`, `+`, `@`, tab, CR, or `-` (unless matching safe negative number pattern `^-[0-9]+(\.[0-9]+)?(°[CF])?$`).

### 6.5 File Permissions (Unix)
- Config directory: `0700` (owner rwx only)
- Config file: `0600` (owner rw only)
- Log directory: `0700`
- Log files: `0600`

### 6.6 Settings Persistence
- Atomic writes via `QSaveFile` (prevents corruption on crash)
- Settings file size guard: max 5 MB when loading
- Refresh interval bounded: 1–240 minutes
- Max 20 favorite locations enforced on load and save

---

## 7. UI Structure (6 Tabs)

| # | Tab | Contents |
|---|---|---|
| 0 | **Overview** | Hero card (icon, temp, condition, location), current conditions grid (humidity, dew point, wind, gusts, pressure, cloud cover, precip, UV), Sun & Moon card (sunrise, sunset, daylight, moon phase), Next 12 Hours horizontal strip, Today's Outlook (plain-language) |
| 1 | **Forecast** | 7-day table (Day, Conditions, High, Low, Precip %, Precip, Max Wind) + Plain-Language Multi-Day Forecast text |
| 2 | **All Locations** | Table of all saved locations with current temp/condition; double-click to switch active |
| 3 | **Interactive Map** | Zoomable map with layer toggles (Radar, Satellite, Hurricane, Severe, Winter), radar loop playback, tracker status, click-to-inspect panel; sub-tabs for Static & Loop Imagery |
| 4 | **Alerts** | Active NWS alerts list with full details (headline, description, instructions, area, severity, effective/expires) |
| 5 | **Log** | Daily CSV log viewer with reload and open-folder buttons |

### Top Bar (always visible)
`Location: [dropdown] [+ Add Location] [Refresh (F5)] [Units: °F/°C] [Preferences]`

### Alert Banner
Red clickable banner appears below top bar when active alerts exist; clicking jumps to Alerts tab (index 4).

### Status Bar
Left: last updated timestamp. Right: `Data: Open-Meteo • NOAA/NWS • Zippopotam.us`

---

## 8. CLI Arguments

| Flag | Description |
|---|---|
| `-m`, `--minimized` | Start minimized to system tray |
| `--tab <index>` | Open directly to tab index (0..5) |
| `--map-view <mode>` | Initial map view: `local` or `us` |
| `--export-icons <dir>` | Export hicolor PNG icons (16,24,32,48,64,128,256,512) to directory and exit |
| `-h`, `--help` | Show help |
| `-v`, `--version` | Show version |

---

## 9. Keyboard Shortcuts

| Key | Action |
|---|---|
| `F5` | Refresh active location |

---

## 10. File System Layout

### Configuration
- **Linux**: `~/.config/fairweather/settings.json`
- **macOS**: `~/Library/Preferences/fairweather/settings.json`
- **Windows**: `%APPDATA%/fairweather/settings.json`

### Logs
- **Linux**: `~/.local/share/fairweather/logs/YYYY-MM-DD.csv`
- **macOS**: `~/Library/Application Support/fairweather/logs/YYYY-MM-DD.csv`
- **Windows**: `%LOCALAPPDATA%/fairweather/logs/YYYY-MM-DD.csv`

### Map Tile Cache
- Disk cache directory for OpenStreetMap base tiles (platform cache location)

---

## 11. Build & Test

### Build
```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build
```

### Test
```bash
cd build && ctest
# or
./build/fairweather_tests
```

### Test Coverage Areas
- WMO weather code descriptions and categories
- Compass direction calculation
- Unit conversions (temp, pressure, wind, precip)
- Dew point calculation
- Moon phase calculation (new moon, full moon detection)
- Plain-language forecast generation
- JSON parsers (Open-Meteo geocoding, Zippopotam, NWS alerts)
- CSV escaping and injection protection
- URL allowlisting (RainViewer, media)
- Settings persistence round-trip
- Web Mercator projection math
- Point-in-polygon testing

---

## 12. Key Constants Reference

```cpp
kMaxFavoriteLocations   = 20
kAppVersion             = "0.2.2"
kMaxJsonResponseBytes   = 5 * 1024 * 1024   // 5 MB
kMaxTileResponseBytes   = 2 * 1024 * 1024   // 2 MB
kMaxMediaResponseBytes  = 15 * 1024 * 1024  // 15 MB

// Moon calculation
Synodic month           = 29.530588853 days
Epoch (new moon)        = 2000-01-06 18:14:00 UTC

// Dew point (Magnus formula)
a = 17.625, b = 243.04

// Map defaults
Default center          = 39.5°N, 96°W (US overview)
Default zoom            = 5
Radar loop frames       = 7 (past 50 minutes to live)

// Refresh
Default interval        = 15 minutes
Min/Max interval        = 1 / 240 minutes
```

---

## 13. Signal/Slot Architecture (Qt)

### WeatherClient Signals
| Signal | Payload | Emitted When |
|---|---|---|
| `locationSearchFinished` | `results, error` | Geocoding search completes |
| `weatherReady` | `WeatherSnapshot` | Forecast fetch completes |
| `alertsReady` | `locationId, alerts, error` | NWS alerts fetch completes |
| `radarStationDiscovered` | `locationId, station` | NWS radar station found |
| `mediaImageReady` | `tag, data, contentType, error` | Satellite/radar image downloaded |

### TrackerClient Signals
| Signal | Payload | Emitted When |
|---|---|---|
| `hurricaneDataReady` | `storms, features, statusText` | All hurricane data fetched |
| `severeTornadoDataReady` | `features, statusText` | All severe weather data fetched |
| `iceWinterDataReady` | `features, statusText` | All winter weather data fetched |
| `rainViewerReady` | `RainViewerInfo` | RainViewer metadata fetched |

### WeatherMapWidget Signals
| Signal | Payload | Emitted When |
|---|---|---|
| `featureClicked` | `MapOverlayFeature` | User clicks a map overlay |
| `zoomChanged` | `zoom` | Zoom level changes |
| `radarFrameChanged` | `label` | Radar animation frame advances |

---

## 14. Design Patterns & Conventions

1. **Namespace**: All code in `namespace fw`
2. **Naming**: `camelCase` for methods/variables, `PascalCase` for classes/structs, `kConstantName` for constants, `m_memberVar` for members
3. **Pure parsers**: JSON parsing logic is `static` and side-effect-free for unit testability (e.g., `parseOpenMeteoForecast`, `parseNwsAlerts`, `parseSpcOutlookGeoJson`)
4. **Signal/Slot**: Qt's signal/slot mechanism for async network callbacks
5. **RAII**: `QNetworkReply::deleteLater()` pattern for cleanup
6. **Atomic writes**: `QSaveFile` for settings persistence
7. **Size guards**: Every network reply passes through `attachResponseSizeGuard()` + `readBoundedReply()`
8. **Procedural icons**: All icons rendered at runtime via QPainter (no image assets for weather conditions)
9. **Metric internally**: All data stored in metric units; conversion at display layer only

---

## 15. Packaging & Distribution

| Platform | Formats | Scripts |
|---|---|---|
| Linux | DEB, RPM, AppImage, source tarball | `packaging/build-deb.sh`, `packaging/rpm/build-rpm.sh`, `packaging/appimage/build-appimage.sh` |
| macOS | .app bundle, .dmg | `packaging/macos/build-macos.sh` |
| Windows | NSIS installer | `packaging/windows/build-windows.ps1` |
| Docker | Docker image | `Dockerfile`, `docs/DOCKER.md` |
| Arch Linux | PKGBUILD | `packaging/arch/PKGBUILD` |

### CI/CD (GitHub Actions)
- `ci.yml` — Build and test on push/PR
- `release.yml` — Release packaging
- `sign-release.yml` — Cosign keyless signing + GitHub artifact attestations
- `codeql.yml` — CodeQL security analysis
- `security.yml` — Trivy vulnerability scanning

---

*Document generated from Fairweather v0.2.2 source code analysis. Last updated: 2025-12-20.*
