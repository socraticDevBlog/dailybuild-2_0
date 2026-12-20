/**
 * Browser geolocation — picks up the user's position via the W3C Geolocation
 * API (navigator.geolocation) and resolves it to a Location through
 * BigDataCloud's keyless reverse-geocode-client endpoint.
 * CORS: verified `Access-Control-Allow-Origin: *` on the endpoint.
 * Requires a secure context (HTTPS or localhost); resolves null when
 * unsupported, denied, or timed out — the caller falls back to defaults.
 */

import { isValidCoordinates } from '../core/geo.js';
import { makeLocation } from './openMeteo.js';

const REVERSE_GEOCODE_URL = 'https://api.bigdatacloud.net/data/reverse-geocode-client';

/**
 * Pure parser — unit-testable against fixtures.
 * Maps a BigDataCloud reverse-geocode response onto the app's Location shape
 * (same shaping as makeLocation in openMeteo.js).
 */
export function parseReverseGeocode(data, latitude, longitude) {
  return makeLocation({
    name: data.city || data.locality || 'Current location',
    admin1: data.principalSubdivision ?? '',
    country: data.countryName ?? '',
    country_code: data.countryCode ?? '',
    postcodes: data.postcode ? [data.postcode] : [],
    latitude,
    longitude,
  });
}

/** Reverse-geocode lat/lon to a Location. Throws on HTTP/parse failure. */
export async function reverseGeocode(latitude, longitude, signal) {
  const url = new URL(REVERSE_GEOCODE_URL);
  url.search = new URLSearchParams({
    latitude: latitude.toFixed(5),
    longitude: longitude.toFixed(5),
    localityLanguage: 'en',
  });
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Reverse geocoding failed: HTTP ${res.status}`);
  return parseReverseGeocode(await res.json(), latitude, longitude);
}

/**
 * Detect the user's current location. Resolves to a Location, or null when
 * geolocation is unsupported/denied/timeout or the coordinates are invalid.
 * If reverse geocoding fails but the position is known, resolves to a
 * coordinate-only "Current location" (regional alerts/radar fall back to the
 * global providers via the registries).
 */
export function detectCurrentLocation(options = {}) {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        if (!isValidCoordinates(latitude, longitude)) { resolve(null); return; }
        try {
          resolve(await reverseGeocode(latitude, longitude));
        } catch {
          resolve(makeLocation({ name: 'Current location', latitude, longitude }));
        }
      },
      () => resolve(null), // denied, unavailable, or timeout
      { timeout: 10000, maximumAge: 300000, ...options },
    );
  });
}
