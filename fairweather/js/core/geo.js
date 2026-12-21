/**
 * Geospatial helpers — point-in-polygon ported from fairweather/src/map_types.h
 * (ray-casting algorithm, identical semantics to the native app).
 * Original project: https://github.com/lord3nd3r/fairweather
 * MIT License — Copyright (c) 2026 Kristopher Craig. See LICENSE.
 */

/** @param {{x:number,y:number}} pt  @param {Array<{x:number,y:number}>} ring */
export function pointInRing(pt, ring) {
  const n = ring.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i].x, yi = ring[i].y;
    const xj = ring[j].x, yj = ring[j].y;
    const intersect = ((yi > pt.y) !== (yj > pt.y)) &&
      (pt.x < ((xj - xi) * (pt.y - yi)) / ((yj - yi) + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Test whether a lon/lat point is inside a GeoJSON geometry (Polygon or MultiPolygon).
 * @param {number} lon @param {number} lat
 * @param {object|null} geometry GeoJSON geometry object
 */
export function pointInGeometry(lon, lat, geometry) {
  if (!geometry) return false;
  const pt = { x: lon, y: lat };
  const testPolygon = (coords) => {
    // coords: [outerRing, ...holes], each ring is [[lon,lat],...]
    if (!coords || !coords.length) return false;
    const outer = coords[0].map(([x, y]) => ({ x, y }));
    if (!pointInRing(pt, outer)) return false;
    for (let h = 1; h < coords.length; h++) {
      const hole = coords[h].map(([x, y]) => ({ x, y }));
      if (pointInRing(pt, hole)) return false; // inside a hole
    }
    return true;
  };

  if (geometry.type === 'Polygon') return testPolygon(geometry.coordinates);
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.some((poly) => testPolygon(poly));
  }
  return false;
}

/** Bounding box around a point, as [minLon, minLat, maxLon, maxLat] (OGC/GeoJSON axis order). */
export function bboxAround(lat, lon, deltaDeg = 2) {
  return [lon - deltaDeg, lat - deltaDeg, lon + deltaDeg, lat + deltaDeg];
}

export function isValidCoordinates(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) &&
    lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

/** Great-circle distance in km (haversine). */
export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
