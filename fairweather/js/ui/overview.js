/**
 * Overview tab — hero conditions, details grid, sun & moon, hourly strip,
 * today's plain-language outlook. Mirrors the native app's Overview tab.
 */

import { weatherCodeDescription, weatherEmoji } from '../core/weatherCodes.js';
import { calculateMoonInfo, moonEmoji } from '../core/moon.js';
import { buildDayPlainForecast } from '../core/narrative.js';
import {
  formatTemp, formatTempShort, formatWind, formatWindSpeed,
  formatPressure, formatPrecip, calculateDewPointC,
} from '../core/units.js';

const $ = (id) => document.getElementById(id);

function statRow(grid, label, value) {
  const k = document.createElement('span'); k.className = 'k'; k.textContent = label;
  const v = document.createElement('span'); v.textContent = value;
  grid.append(k, v);
}

function formatHour(isoLocal) {
  // Open-Meteo returns local times like "2026-12-20T14:00"
  const t = isoLocal.split('T')[1] ?? isoLocal;
  const [hh, mm] = t.split(':').map(Number);
  const ampm = hh >= 12 ? 'PM' : 'AM';
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${ampm}`;
}

function formatSunTime(isoLocal) {
  const t = isoLocal.split('T')[1] ?? '';
  const [hh, mm] = t.split(':').map(Number);
  if (Number.isNaN(hh)) return '--';
  const ampm = hh >= 12 ? 'PM' : 'AM';
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${ampm}`;
}

function dayLength(sunriseIso, sunsetIso) {
  const rise = sunriseIso.split('T')[1], set = sunsetIso.split('T')[1];
  if (!rise || !set) return '--';
  const [rh, rm] = rise.split(':').map(Number);
  const [sh, sm] = set.split(':').map(Number);
  let mins = (sh * 60 + sm) - (rh * 60 + rm);
  if (mins < 0) mins += 1440;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export function renderOverview(snapshot, units) {
  const c = snapshot.current;
  const today = snapshot.daily[0];

  $('hero-location').textContent = snapshot.location.displayName;
  $('hero-icon').textContent = weatherEmoji(c.weatherCode, c.isDay);
  $('hero-temp').textContent = formatTempShort(c.temperatureC, units);
  $('hero-cond').textContent = weatherCodeDescription(c.weatherCode);
  $('hero-sub').textContent =
    `Feels like ${formatTemp(c.apparentTempC, units)}` +
    (today ? ` • High ${formatTemp(today.tempMaxC, units)} / Low ${formatTemp(today.tempMinC, units)}` : '');

  const grid = $('conditions-grid');
  grid.innerHTML = '';
  statRow(grid, 'Humidity:', `${c.humidityPercent}%`);
  statRow(grid, 'Dew Point:', formatTemp(calculateDewPointC(c.temperatureC, c.humidityPercent), units));
  statRow(grid, 'Wind:', formatWind(c.windSpeedKmh, c.windDirectionDeg, units));
  statRow(grid, 'Wind Gusts:', formatWindSpeed(c.windGustsKmh, units));
  statRow(grid, 'Pressure:', formatPressure(c.pressureHpa, units));
  statRow(grid, 'Cloud Cover:', `${c.cloudCoverPercent}%`);
  statRow(grid, 'Precipitation:', formatPrecip(c.precipitationMm, units));
  statRow(grid, 'Max UV Today:', today ? today.uvIndexMax.toFixed(1) : '--');

  const astro = $('astro-grid');
  astro.innerHTML = '';
  if (today) {
    statRow(astro, 'Sunrise:', formatSunTime(today.sunriseIso));
    statRow(astro, 'Sunset:', formatSunTime(today.sunsetIso));
    statRow(astro, 'Daylight:', dayLength(today.sunriseIso, today.sunsetIso));
  }
  const moon = calculateMoonInfo();
  $('moon-icon').textContent = moonEmoji(moon.phaseFraction);
  $('moon-info').textContent =
    `${moon.phaseName} • ${moon.illuminationPercent.toFixed(0)}% illuminated • ` +
    `Full in ${moon.daysToFullMoon}d • New in ${moon.daysToNewMoon}d`;

  // Hourly strip: next 12 hours from now.
  const strip = $('hourly-strip');
  strip.innerHTML = '';
  const upcoming = snapshot.hourly.filter((h) => h.time >= snapshot.current.observedAt?.slice(0, 13)).slice(0, 12);
  for (const h of (upcoming.length ? upcoming : snapshot.hourly.slice(0, 12))) {
    const card = document.createElement('div');
    card.className = 'hour-card';
    card.innerHTML =
      `<div class="h-time">${formatHour(h.time)}</div>` +
      `<div class="h-icon">${weatherEmoji(h.weatherCode, h.isDay)}</div>` +
      `<div class="h-temp">${formatTempShort(h.temperatureC, units)}</div>` +
      `<div class="h-precip">💧${h.precipProbability}%</div>`;
    strip.appendChild(card);
  }

  $('today-outlook').textContent = today
    ? buildDayPlainForecast(today, units, true)
    : 'Waiting for forecast data…';
}
