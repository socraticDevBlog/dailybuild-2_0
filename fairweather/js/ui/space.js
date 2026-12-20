/**
 * Space tab — Mars weather (real NASA InSight measurements, historical)
 * and the Moon (phase from the local astronomical calculation; the Moon
 * has no atmosphere, hence no weather — labeled as such).
 */

import { calculateMoonInfo, moonEmoji } from '../core/moon.js';
import { formatTemp, formatPressure, formatWindSpeed } from '../core/units.js';

const $ = (id) => document.getElementById(id);

function statRow(grid, label, value) {
  const k = document.createElement('span'); k.className = 'k'; k.textContent = label;
  const v = document.createElement('span'); v.textContent = value;
  grid.append(k, v);
}

/** Mars card — latest sol stats + recent-sols table. */
export function renderMars(mars, units, error = '') {
  const content = $('mars-content');
  content.innerHTML = '';
  if (error) {
    content.innerHTML = `<p class="muted">Unavailable: ${error}</p>`;
    return;
  }
  if (!mars || !mars.sols.length) {
    content.innerHTML = '<p class="muted">No Mars data.</p>';
    return;
  }

  const latest = mars.sols[0];
  const grid = document.createElement('div');
  grid.className = 'stats-grid';
  const t = latest.tempC;
  statRow(grid, 'Sol', latest.sol);
  statRow(grid, 'Season (northern)', latest.season || '--');
  statRow(grid, 'Air temp (avg)',
    t && t.av !== null ? formatTemp(t.av, units) : '--');
  statRow(grid, 'Air temp (min / max)',
    t && t.mn !== null && t.mx !== null
      ? `${formatTemp(t.mn, units)} / ${formatTemp(t.mx, units)}` : '--');
  statRow(grid, 'Pressure (avg)',
    latest.pressurePa && latest.pressurePa.av !== null
      ? formatPressure(latest.pressurePa.av / 100, units) : '--');
  statRow(grid, 'Wind (avg)',
    latest.windMs && latest.windMs.av !== null
      ? formatWindSpeed(latest.windMs.av * 3.6, units) : '--');
  statRow(grid, 'Wind direction', latest.windDir ?? '--');
  statRow(grid, 'Measured (UTC)', latest.firstUtc ? latest.firstUtc.slice(0, 10) : '--');
  content.appendChild(grid);

  if (mars.sols.length > 1) {
    const table = document.createElement('table');
    table.innerHTML =
      '<thead><tr><th>Sol</th><th>Temp avg</th><th>Pressure</th><th>Wind</th></tr></thead><tbody></tbody>';
    const tbody = table.querySelector('tbody');
    for (const s of mars.sols) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td></td><td></td><td></td><td></td>';
      const cells = tr.querySelectorAll('td');
      cells[0].textContent = s.sol;
      cells[1].textContent = s.tempC && s.tempC.av !== null ? formatTemp(s.tempC.av, units) : '--';
      cells[2].textContent = s.pressurePa && s.pressurePa.av !== null
        ? formatPressure(s.pressurePa.av / 100, units) : '--';
      cells[3].textContent = s.windMs && s.windMs.av !== null
        ? formatWindSpeed(s.windMs.av * 3.6, units) : '--';
      tbody.appendChild(tr);
    }
    content.appendChild(table);
  }

  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent =
    'Real measurements from NASA\'s InSight lander (Elysium Planitia) — historical: ' +
    'the mission ended December 2022. Source: NASA InSight Weather API (api.nasa.gov).';
  content.appendChild(note);
}

/** Moon card — local phase calculation; the Moon has no weather. */
export function renderMoon() {
  const content = $('moon-space-content');
  content.innerHTML = '';
  const info = calculateMoonInfo(new Date());

  const row = document.createElement('div');
  row.className = 'moon-row';
  const icon = document.createElement('span');
  icon.className = 'moon-icon';
  icon.textContent = moonEmoji(info.phaseFraction);
  const text = document.createElement('span');
  text.textContent =
    `${info.phaseName} — ${info.illuminationPercent.toFixed(1)}% illuminated ` +
    `(moon age ${info.ageDays.toFixed(1)} days)`;
  row.append(icon, text);
  content.appendChild(row);

  const grid = document.createElement('div');
  grid.className = 'stats-grid';
  statRow(grid, 'Days to full moon', String(info.daysToFullMoon));
  statRow(grid, 'Days to new moon', String(info.daysToNewMoon));
  content.appendChild(grid);

  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent =
    'The Moon has no atmosphere — there is no weather. Phase and illumination ' +
    'are computed locally from astronomical algorithms (no network source needed).';
  content.appendChild(note);
}
