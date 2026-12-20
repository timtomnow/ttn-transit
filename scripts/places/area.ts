// Service-area helpers for the place import (Phase 14). Pure.

import type { LatLon, PlaceRow } from '../../src/data/placeTypes';
import { haversineM } from '../../src/lib/geo/polyline';
import { AREA_CATEGORIES, type Bbox, type RawStreet } from './osm';

/** Places further than this from every served stop are left out (no bus near them anyway). */
export const SERVICE_RADIUS_M = 1500;

type Located = { lat: number; lon: number };

/** The stops' bounding box, grown by `marginM` on each side. */
export function bboxAround(stops: readonly Located[], marginM = SERVICE_RADIUS_M): Bbox {
  const lats = stops.map((s) => s.lat);
  const lons = stops.map((s) => s.lon);
  const dLat = marginM / 111_320;
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const dLon = marginM / (111_320 * Math.cos((midLat * Math.PI) / 180));
  const r = (x: number) => Math.round(x * 1e4) / 1e4;
  return {
    south: r(Math.min(...lats) - dLat),
    west: r(Math.min(...lons) - dLon),
    north: r(Math.max(...lats) + dLat),
    east: r(Math.max(...lons) + dLon),
  };
}

/** "Is this point within maxM of any stop?", using a coarse grid so it stays fast. */
export function nearAnyStop(stops: readonly Located[], maxM = SERVICE_RADIUS_M): (p: LatLon) => boolean {
  const CELL = 0.02; // degrees: ~2.2 km north–south, ~1.5 km east–west here
  const key = (lat: number, lon: number) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;
  const grid = new Map<string, Located[]>();
  for (const s of stops) {
    const k = key(s.lat, s.lon);
    grid.set(k, [...(grid.get(k) ?? []), s]);
  }
  return ([lat, lon]) => {
    const gy = Math.floor(lat / CELL);
    const gx = Math.floor(lon / CELL);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const s of grid.get(`${gy + dy}:${gx + dx}`) ?? []) {
          if (haversineM([lat, lon], [s.lat, s.lon]) <= maxM) return true;
        }
      }
    }
    return false;
  };
}

/** Keep places near a stop, and streets with any point near one. */
export function limitToServiceArea(
  places: readonly PlaceRow[],
  streets: readonly RawStreet[],
  near: (p: LatLon) => boolean,
): { places: PlaceRow[]; streets: RawStreet[] } {
  return { places: places.filter((p) => near(p.p)), streets: streets.filter((s) => s.p.some(near)) };
}

/** For places with no address (towns and neighbourhoods aside): the nearest street's name (within 300 m), as "Near …". */
export function addNearestStreets(places: PlaceRow[], streets: readonly RawStreet[], maxM = 300): void {
  const CELL = 0.01;
  const key = (lat: number, lon: number) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;
  const grid = new Map<string, { name: string; p: LatLon }[]>();
  for (const s of streets) {
    for (const p of s.p) {
      const gk = key(p[0], p[1]);
      grid.set(gk, [...(grid.get(gk) ?? []), { name: s.n, p }]);
    }
  }
  for (const place of places) {
    if (place.ad || AREA_CATEGORIES.has(place.c)) continue;
    let best: string | undefined;
    let bestM = maxM;
    const gy = Math.floor(place.p[0] / CELL);
    const gx = Math.floor(place.p[1] / CELL);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const pt of grid.get(`${gy + dy}:${gx + dx}`) ?? []) {
          const m = haversineM(place.p, pt.p);
          if (m < bestM) {
            bestM = m;
            best = pt.name;
          }
        }
      }
    }
    if (best && best !== place.n) place.nr = best;
  }
}
