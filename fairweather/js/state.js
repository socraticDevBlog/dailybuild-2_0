/**
 * Settings persistence — mirrors AppSettings in fairweather/src/weather_types.h
 * and SettingsManager (settings_manager.cpp). Storage: localStorage.
 * Original project: https://github.com/lord3nd3r/fairweather
 * MIT License — Copyright (c) 2026 Kristopher Craig. See LICENSE.
 */

import { UnitSystem } from './core/units.js';
import { makeLocationId, displayName } from './services/openMeteo.js';

export const MAX_FAVORITE_LOCATIONS = 20;
const STORAGE_KEY = 'fairweather.settings';

export const ThemeId = Object.freeze({
  CLEAR_SKY_LIGHT: 'clear_sky_light',
  MIDNIGHT_SLATE: 'midnight_slate',
  CLASSIC_DESKTOP: 'classic_desktop',
});

/** Default settings — identical to SettingsManager::defaultSettings() (Chicago). */
export function defaultSettings() {
  const chicago = {
    id: makeLocationId('Chicago', 41.85003, -87.65005),
    name: 'Chicago', admin1: 'Illinois', country: 'United States',
    countryCode: 'US', postalCode: '60601', timezone: 'America/Chicago',
    latitude: 41.85003, longitude: -87.65005,
  };
  chicago.displayName = displayName(chicago);
  return {
    locations: [chicago],
    activeLocationIndex: 0,
    units: UnitSystem.US,
    refreshIntervalMinutes: 15,
    theme: ThemeId.MIDNIGHT_SLATE,
    notificationsEnabled: true,
    nasaApiKey: '', // blank → DEMO_KEY (rate-limited) for the Mars weather feed
  };
}

/** True when settings were previously saved (i.e. this is not a first visit). */
export function hasSavedSettings() {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSettings();
    const s = JSON.parse(raw);
    const defaults = defaultSettings();
    const settings = { ...defaults, ...s };
    settings.locations = (s.locations ?? [])
      .slice(0, MAX_FAVORITE_LOCATIONS)
      .filter((l) => l.name && Number.isFinite(l.latitude) && Number.isFinite(l.longitude));
    if (!settings.locations.length) return defaults;
    settings.activeLocationIndex = Math.min(
      Math.max(0, s.activeLocationIndex ?? 0), settings.locations.length - 1);
    settings.refreshIntervalMinutes = Math.min(240, Math.max(1, s.refreshIntervalMinutes ?? 15));
    return settings;
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(settings) {
  const toSave = { ...settings, locations: settings.locations.slice(0, MAX_FAVORITE_LOCATIONS) };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
}
