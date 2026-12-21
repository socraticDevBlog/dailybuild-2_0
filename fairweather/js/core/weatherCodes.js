/**
 * WMO weather interpretation codes — ported from fairweather/src/weather_utils.cpp
 * Maps Open-Meteo weather_code values to descriptions and categories.
 * Original project: https://github.com/lord3nd3r/fairweather
 * MIT License — Copyright (c) 2026 Kristopher Craig. See LICENSE.
 */

export const WeatherCategory = Object.freeze({
  CLEAR: 'clear', PARTLY_CLOUDY: 'partly-cloudy', OVERCAST: 'overcast',
  FOG: 'fog', DRIZZLE: 'drizzle', RAIN: 'rain', FREEZING_RAIN: 'freezing-rain',
  SNOW: 'snow', SHOWERS: 'showers', THUNDERSTORM: 'thunderstorm', UNKNOWN: 'unknown',
});

const DESCRIPTIONS = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Depositing rime fog',
  51: 'Light drizzle', 53: 'Moderate drizzle', 55: 'Dense drizzle',
  56: 'Light freezing drizzle', 57: 'Dense freezing drizzle',
  61: 'Slight rain', 63: 'Moderate rain', 65: 'Heavy rain',
  66: 'Light freezing rain', 67: 'Heavy freezing rain',
  71: 'Slight snowfall', 73: 'Moderate snowfall', 75: 'Heavy snowfall', 77: 'Snow grains',
  80: 'Slight rain showers', 81: 'Moderate rain showers', 82: 'Violent rain showers',
  85: 'Slight snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with slight hail', 99: 'Thunderstorm with heavy hail',
};

const CATEGORIES = {
  0: WeatherCategory.CLEAR, 1: WeatherCategory.CLEAR,
  2: WeatherCategory.PARTLY_CLOUDY, 3: WeatherCategory.OVERCAST,
  45: WeatherCategory.FOG, 48: WeatherCategory.FOG,
  51: WeatherCategory.DRIZZLE, 53: WeatherCategory.DRIZZLE, 55: WeatherCategory.DRIZZLE,
  56: WeatherCategory.FREEZING_RAIN, 57: WeatherCategory.FREEZING_RAIN,
  66: WeatherCategory.FREEZING_RAIN, 67: WeatherCategory.FREEZING_RAIN,
  61: WeatherCategory.RAIN, 63: WeatherCategory.RAIN, 65: WeatherCategory.RAIN,
  71: WeatherCategory.SNOW, 73: WeatherCategory.SNOW, 75: WeatherCategory.SNOW,
  77: WeatherCategory.SNOW, 85: WeatherCategory.SNOW, 86: WeatherCategory.SNOW,
  80: WeatherCategory.SHOWERS, 81: WeatherCategory.SHOWERS, 82: WeatherCategory.SHOWERS,
  95: WeatherCategory.THUNDERSTORM, 96: WeatherCategory.THUNDERSTORM, 99: WeatherCategory.THUNDERSTORM,
};

export function weatherCodeDescription(code) {
  return DESCRIPTIONS[code] ?? 'Unknown conditions';
}

export function weatherCodeCategory(code) {
  return CATEGORIES[code] ?? WeatherCategory.UNKNOWN;
}

/**Emoji icon per category + day/night — replaces the native app's procedural QPainter icons. */
export function weatherEmoji(code, isDay = true) {
  const cat = weatherCodeCategory(code);
  const night = !isDay;
  switch (cat) {
    case WeatherCategory.CLEAR: return night ? '🌙' : '☀️';
    case WeatherCategory.PARTLY_CLOUDY: return night ? '☁️' : '⛅';
    case WeatherCategory.OVERCAST: return '☁️';
    case WeatherCategory.FOG: return '🌫️';
    case WeatherCategory.DRIZZLE: return '🌦️';
    case WeatherCategory.RAIN: return '🌧️';
    case WeatherCategory.FREEZING_RAIN: return '🌨️';
    case WeatherCategory.SNOW: return '❄️';
    case WeatherCategory.SHOWERS: return '🌦️';
    case WeatherCategory.THUNDERSTORM: return '⛈️';
    default: return '🌡️';
  }
}
