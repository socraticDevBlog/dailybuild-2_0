/**
 * Extras tab — air quality, marine conditions, and river discharge
 * (Open-Meteo sibling APIs). Each renderer tolerates null data (inland
 * locations have no marine data, small rivers may have no discharge model).
 */

import { formatWaveHeight, formatDischarge } from '../core/units.js';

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

export function renderFlood(flood, units, error = '') {
  const content = $('flood-content');
  content.innerHTML = '';
  if (error) { content.innerHTML = `<p class="muted">Unavailable: ${error}</p>`; return; }
  if (!flood || !flood.days.length) {
    content.innerHTML = '<p class="muted">No river discharge data for this location.</p>';
    return;
  }
  const table = document.createElement('table');
  table.innerHTML =
    '<thead><tr><th>Day</th><th>Discharge</th><th>vs. mean</th></tr></thead><tbody></tbody>';
  const tbody = table.querySelector('tbody');
  for (const day of flood.days) {
    const tr = document.createElement('tr');
    const pct = (day.discharge !== null && day.mean) ?
      `${Math.round((day.discharge / day.mean) * 100)}%` : '--';
    tr.innerHTML = '<td></td><td></td><td></td>';
    const cells = tr.querySelectorAll('td');
    cells[0].textContent = day.date;
    cells[1].textContent = formatDischarge(day.discharge, units);
    cells[2].textContent = pct;
    tbody.appendChild(tr);
  }
  content.appendChild(table);
  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent = 'Modelled river discharge (GloFAS) — not a flood warning.';
  content.appendChild(note);
}
