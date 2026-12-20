// Stops near you or near a place (Phase 14). Pure; runs on the device.
//
// Distances are straight lines (as the crow flies), like the transfer walks
// in lib/trip/transfer.ts. "Stops near me" keeps, for each route and
// direction, only the nearest stop you can board there: at most two per
// two-way route, one per loop.

import type { LatLon, Place } from '@/data/placeTypes';
import type { RouteFile, StopInfo } from '@/data/types';
import { haversineM } from '@/lib/geo/polyline';
import { MAX_WALK_M } from '@/lib/trip/transfer';
import { nearSections } from '@/lib/trip/stopList';

/** "Near" = within this straight-line distance (the same 1 km as a transfer walk). */
export const NEAR_RADIUS_M = MAX_WALK_M;
/** Nothing that near: show this many of the closest stops instead. */
export const FALLBACK_COUNT = 3;

/** Where "near" is measured from. Your location is kept in memory only, never stored or sent. */
export type Origin = { kind: 'me'; point: LatLon; accuracyM: number } | { kind: 'place'; place: Place };

export const originPoints = (o: Origin): readonly LatLon[] => (o.kind === 'me' ? [o.point] : o.place.points);

export type NearStop = { stopId: string; meters: number };

type Located = Pick<StopInfo, 'id' | 'lat' | 'lon'>;

/** The straight-line distance from the nearest of `points` to (lat, lon). */
export function distanceFrom(points: readonly LatLon[], lat: number, lon: number): number {
  let best = Infinity;
  for (const p of points) {
    const m = haversineM(p, [lat, lon]);
    if (m < best) best = m;
  }
  return best;
}

/**
 * `stops` near `points`, nearest first. Within `maxM`; if none is, the
 * FALLBACK_COUNT closest (`within` = false) so there's always an answer.
 */
export function stopsNear(
  points: readonly LatLon[],
  stops: readonly Located[],
  maxM = NEAR_RADIUS_M,
): { stops: NearStop[]; within: boolean } {
  const all = stops
    .map((s) => ({ stopId: s.id, meters: Math.round(distanceFrom(points, s.lat, s.lon)) }))
    .sort((a, b) => a.meters - b.meters || a.stopId.localeCompare(b.stopId));
  const near = all.filter((s) => s.meters <= maxM);
  return near.length ? { stops: near, within: true } : { stops: all.slice(0, FALLBACK_COUNT), within: false };
}

/** A route + direction you can catch at a stop. */
export type Catch = { routeId: string; directionId: number; headsign: string; twoWay: boolean };
export type NearStopCatches = NearStop & { catches: Catch[] };

/**
 * For each route and direction in `files`, the nearest stop in `near` where
 * you can board it; then those stops, each once, nearest first, with what
 * you catch there. (A route's last stop doesn't count: you can't board.)
 */
export function nearestByDirection(files: readonly RouteFile[], near: readonly NearStop[]): NearStopCatches[] {
  const sections = nearSections(
    files,
    near.map((n) => ({ toStopId: n.stopId, meters: n.meters })),
  );
  const meters = new Map(near.map((n) => [n.stopId, n.meters]));
  const byStop = new Map<string, NearStopCatches>();
  for (const s of sections) {
    const stopId = s.items[0].stopId;
    const entry = byStop.get(stopId) ?? { stopId, meters: meters.get(stopId) ?? 0, catches: [] };
    entry.catches.push({ routeId: s.routeId, directionId: s.directionId, headsign: s.headsign, twoWay: s.twoWay });
    byStop.set(stopId, entry);
  }
  return [...byStop.values()].sort((a, b) => a.meters - b.meters || a.stopId.localeCompare(b.stopId));
}

/** The route ids serving any of these stops (to load their route files). */
export function routesAt(near: readonly NearStop[], stopById: ReadonlyMap<string, StopInfo>): string[] {
  const ids = new Set<string>();
  for (const n of near) for (const r of stopById.get(n.stopId)?.routes ?? []) ids.add(r);
  return [...ids].sort();
}
