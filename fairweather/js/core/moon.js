/**
 * Moon phase calculation — ported from calculateMoonInfo() in fairweather/src/weather_utils.cpp
 * Reference: known New Moon 2000-01-06 18:14:00 UTC; synodic month 29.530588853 days.
 * Original project: https://github.com/lord3nd3r/fairweather
 * MIT License — Copyright (c) 2026 Kristopher Craig. See LICENSE.
 */

const SYNODIC_MONTH = 29.530588853;
const EPOCH_UTC_MS = Date.UTC(2000, 0, 6, 18, 14, 0);

export function calculateMoonInfo(date = new Date()) {
  const daysSinceEpoch = (date.getTime() - EPOCH_UTC_MS) / 86400000;
  let age = daysSinceEpoch % SYNODIC_MONTH;
  if (age < 0) age += SYNODIC_MONTH;

  const phase = age / SYNODIC_MONTH; // 0..1
  const illumination = Math.min(100, Math.max(0, (1 - Math.cos(2 * Math.PI * phase)) * 50));

  let phaseName;
  if (phase < 0.03 || phase >= 0.97) phaseName = 'New Moon';
  else if (phase < 0.22) phaseName = 'Waxing Crescent';
  else if (phase < 0.28) phaseName = 'First Quarter';
  else if (phase < 0.47) phaseName = 'Waxing Gibbous';
  else if (phase < 0.53) phaseName = 'Full Moon';
  else if (phase < 0.72) phaseName = 'Waning Gibbous';
  else if (phase < 0.78) phaseName = 'Last Quarter';
  else phaseName = 'Waning Crescent';

  const fullTarget = SYNODIC_MONTH * 0.5;
  const daysToFull = age <= fullTarget ? fullTarget - age : SYNODIC_MONTH - age + fullTarget;
  const daysToNew = SYNODIC_MONTH - age;

  return {
    phaseFraction: phase,
    ageDays: age,
    illuminationPercent: illumination,
    phaseName,
    daysToFullMoon: Math.round(daysToFull),
    daysToNewMoon: Math.round(daysToNew),
  };
}

export function moonEmoji(phaseFraction) {
  if (phaseFraction < 0.03 || phaseFraction >= 0.97) return '🌑';
  if (phaseFraction < 0.22) return '🌒';
  if (phaseFraction < 0.28) return '🌓';
  if (phaseFraction < 0.47) return '🌔';
  if (phaseFraction < 0.53) return '🌕';
  if (phaseFraction < 0.72) return '🌖';
  if (phaseFraction < 0.78) return '🌗';
  return '🌘';
}
