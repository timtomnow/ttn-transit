// Transfers between the buses of a multi-step trip (Phase 12, plan.md §8
// decisions 2026-12-17). Pure.
//
// - A trip has up to MAX_LEGS buses.
// - The next bus is caught at the stop you got off at, or any stop within
//   MAX_WALK_M (straight line between the stops).
// - Walking takes 1 minute per 100 m, rounded up (1–100 m = 1 min,
//   101–200 m = 2 min, …); the same stop is 0 min.
// - On top of walking, a change always needs TRANSFER_BUFFER_MIN minutes.

import type { StopInfo } from '@/data/types';
import { haversineM } from '@/lib/geo/polyline';
import type { SavedTrip, StopChoice } from '@/types';

export const MAX_LEGS = 3;
export const MAX_WALK_M = 1000;
export const TRANSFER_BUFFER_MIN = 2;

/** Walking minutes for a distance: ceil(m / 100); 0 m (same stop) = 0. */
export function walkMinutes(meters: number): number {
  return meters <= 0 ? 0 : Math.ceil(Math.round(meters) / 100);
}

export type Walk = { fromStopId: string; toStopId: string; meters: number; minutes: number };

type Located = Pick<StopInfo, 'id' | 'lat' | 'lon'>;

/** The walk between two stops (0 for the same stop), or null if a stop is unknown. */
export function walkBetween(from: string, to: string, stops: ReadonlyMap<string, Located>): Walk | null {
  if (from === to) return { fromStopId: from, toStopId: to, meters: 0, minutes: 0 };
  const a = stops.get(from);
  const b = stops.get(to);
  if (!a || !b) return null;
  const meters = Math.round(haversineM([a.lat, a.lon], [b.lat, b.lon]));
  return { fromStopId: from, toStopId: to, meters, minutes: walkMinutes(meters) };
}

/** Stops within MAX_WALK_M of `from` (including itself), nearest first. */
export function nearbyStops(from: string, stops: readonly Located[], maxM = MAX_WALK_M): Walk[] {
  const origin = stops.find((s) => s.id === from);
  if (!origin) return [];
  const out: Walk[] = [];
  for (const s of stops) {
    const meters = s.id === from ? 0 : Math.round(haversineM([origin.lat, origin.lon], [s.lat, s.lon]));
    if (meters <= maxM) out.push({ fromStopId: from, toStopId: s.id, meters, minutes: walkMinutes(meters) });
  }
  return out.sort((a, b) => a.meters - b.meters || a.toStopId.localeCompare(b.toStopId));
}

const stopOf = (c: StopChoice) => (c.kind === 'stop' ? c.stopId : c.toStopId);
const boardOf = (c: StopChoice) => (c.kind === 'stop' ? c.stopId : c.fromStopId);

/** The walk at each change of a trip (length = legs − 1). Unknown stops count as 0 m. */
export function tripWalks(trip: Pick<SavedTrip, 'legs'>, stops: ReadonlyMap<string, Located>): Walk[] {
  const out: Walk[] = [];
  for (let i = 1; i < trip.legs.length; i++) {
    const from = stopOf(trip.legs[i - 1].alight);
    const to = boardOf(trip.legs[i].board);
    out.push(walkBetween(from, to, stops) ?? { fromStopId: from, toStopId: to, meters: 0, minutes: 0 });
  }
  return out;
}

/** '250 m' / '1.0 km'. */
export function formatDistance(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
}
