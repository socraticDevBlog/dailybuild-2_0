/**
 * Forecast tab — 7-day table + plain-language multi-day summary.
 */

import { weatherCodeDescription, weatherEmoji } from '../core/weatherCodes.js';
import { buildMultiDayPlainSummary } from '../core/narrative.js';
import { formatTemp, formatPrecip, formatWindSpeed } from '../core/units.js';

export function renderForecast(snapshot, units) {
  const tbody = document.querySelector('#forecast-table tbody');
  tbody.innerHTML = '';
  snapshot.daily.forEach((day, i) => {
    const tr = document.createElement('tr');
    const dayLabel = i === 0 ? 'Today'
      : day.date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    tr.innerHTML =
      `<td>${dayLabel}</td>` +
      `<td>${weatherEmoji(day.weatherCode, true)} ${weatherCodeDescription(day.weatherCode)}</td>` +
      `<td>${formatTemp(day.tempMaxC, units)}</td>` +
      `<td>${formatTemp(day.tempMinC, units)}</td>` +
      `<td>${day.precipProbabilityMax}%</td>` +
      `<td>${formatPrecip(day.precipitationSumMm, units)}</td>` +
      `<td>${formatWindSpeed(day.windSpeedMaxKmh, units)}</td>`;
    tbody.appendChild(tr);
  });
  document.getElementById('plain-forecast').textContent = buildMultiDayPlainSummary(snapshot, units);
}
