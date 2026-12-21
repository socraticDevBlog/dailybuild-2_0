/**
 * Extras tab — air quality and marine conditions (Open-Meteo sibling APIs).
 * Each renderer tolerates null data (inland locations have no marine data).
 */

import { formatWaveHeight } from '../core/units.js';
import { mutedNote } from './dom.js';

const $ = (id) => document.getElementById(id);

function statRow(grid, label, value) {
  const k = document.createElement('span'); k.className = 'k'; k.textContent = label;
  const v = document.createElement('span'); v.textContent = value;
  grid.append(k, v);
}

/** European AQI band (0-20 good … >100 extremely poor). */
export function europeanAqiLabel(v) {
  if (v === null || v === undefined) return '';
  if (v <= 20) return 'Good';
  if (v <= 40) return 'Fair';
  if (v <= 60) return 'Moderate';
  if (v <= 80) return 'Poor';
  if (v <= 100) return 'Very poor';
  return 'Extremely poor';
}

/** US AQI band (0-50 good … 301+ hazardous). */
export function usAqiLabel(v) {
  if (v === null || v === undefined) return '';
  if (v <= 50) return 'Good';
  if (v <= 100) return 'Moderate';
  if (v <= 150) return 'Unhealthy for sensitive groups';
  if (v <= 200) return 'Unhealthy';
  if (v <= 300) return 'Very unhealthy';
  return 'Hazardous';
}

export function renderAirQuality(aq, units, error = '') {
  const grid = $('aq-grid');
  grid.innerHTML = '';
  const note = $('aq-note');
  if (error) { note.textContent = `Unavailable: ${error}`; return; }
  if (!aq) { note.textContent = 'No air quality data.'; return; }
  note.textContent = '';
  statRow(grid, 'PM2.5', aq.pm25 === null ? '--' : `${aq.pm25.toFixed(1)} µg/m³`);
  statRow(grid, 'PM10', aq.pm10 === null ? '--' : `${aq.pm10.toFixed(1)} µg/m³`);
  statRow(grid, 'European AQI',
    aq.europeanAqi === null ? '--' : `${Math.round(aq.europeanAqi)} (${europeanAqiLabel(aq.europeanAqi)})`);
  statRow(grid, 'US AQI',
    aq.usAqi === null ? '--' : `${Math.round(aq.usAqi)} (${usAqiLabel(aq.usAqi)})`);
}

export function renderMarine(marine, units, error = '') {
  const grid = $('marine-grid');
  grid.innerHTML = '';
  const note = $('marine-note');
  if (error) { note.textContent = `Unavailable: ${error}`; return; }
  const noData = !marine || (marine.waveHeightM === null && marine.swellHeightM === null);
  if (noData) { note.textContent = 'No marine data for this location (inland?).'; return; }
  note.textContent = '';
  statRow(grid, 'Wave height', formatWaveHeight(marine.waveHeightM, units));
  statRow(grid, 'Swell height', formatWaveHeight(marine.swellHeightM, units));
  statRow(grid, 'Wave period',
    marine.wavePeriodS === null ? '--' : `${marine.wavePeriodS.toFixed(1)} s`);
}
