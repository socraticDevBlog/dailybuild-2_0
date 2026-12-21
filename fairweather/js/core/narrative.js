/**
 * Plain-language forecast narratives — ported from buildDayPlainForecast() and
 * buildMultiDayPlainSummary() in fairweather/src/weather_utils.cpp.
 * Threshold rules are identical to the native app.
 * Original project: https://github.com/lord3nd3r/fairweather
 * MIT License — Copyright (c) 2026 Kristopher Craig. See LICENSE.
 */

import { weatherCodeDescription } from './weatherCodes.js';
import { formatTemp, formatPrecip, formatWindSpeed, formatWind } from './units.js';

export function buildDayPlainForecast(day, units, isToday = false) {
  const dayLabel = isToday
    ? 'Today'
    : day.date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  const cond = weatherCodeDescription(day.weatherCode).toLowerCase();
  const highStr = formatTemp(day.tempMaxC, units, 0);
  const lowStr = formatTemp(day.tempMinC, units, 0);

  const sentences = [
    `${dayLabel}: Expect ${cond} with a high near ${highStr} and a low around ${lowStr}.`,
  ];

  if (day.precipProbabilityMax >= 20 || day.precipitationSumMm >= 0.5) {
    if (day.precipitationSumMm >= 0.5) {
      sentences.push(`Chance of precipitation is ${day.precipProbabilityMax}% (around ${formatPrecip(day.precipitationSumMm, units)} expected).`);
    } else {
      sentences.push(`Chance of precipitation is ${day.precipProbabilityMax}%.`);
    }
  } else {
    sentences.push('Conditions should stay mostly dry.');
  }

  if (day.windSpeedMaxKmh >= 30.0) {
    sentences.push(`Breezy, with winds up to ${formatWindSpeed(day.windSpeedMaxKmh, units)}.`);
  } else if (day.windSpeedMaxKmh >= 15.0) {
    sentences.push(`Winds around ${formatWindSpeed(day.windSpeedMaxKmh, units)}.`);
  } else {
    sentences.push(`Light winds up to ${formatWindSpeed(day.windSpeedMaxKmh, units)}.`);
  }

  if (day.uvIndexMax >= 6.0) {
    sentences.push(`High UV index (${day.uvIndexMax.toFixed(1)}).`);
  }

  return sentences.join(' ');
}

export function buildMultiDayPlainSummary(snapshot, units) {
  if (!snapshot?.current?.valid || !snapshot.daily?.length) {
    return 'Weather forecast data is not yet available for this location.';
  }
  const c = snapshot.current;
  const paragraphs = [
    `Currently in ${snapshot.location.displayName}: ${weatherCodeDescription(c.weatherCode)} and ` +
    `${formatTemp(c.temperatureC, units, 0)} (feels like ${formatTemp(c.apparentTempC, units, 0)}). ` +
    `Humidity is ${c.humidityPercent}%, with ${formatWind(c.windSpeedKmh, c.windDirectionDeg, units)} winds.`,
  ];
  snapshot.daily.forEach((day, i) => {
    paragraphs.push(buildDayPlainForecast(day, units, i === 0));
  });
  return paragraphs.join('\n\n');
}
