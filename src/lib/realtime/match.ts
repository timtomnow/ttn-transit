// Find the live trip update / vehicle for a scheduled trip.
//
// Match on tripId first. trip_ids change when the static feed is regenerated,
// so if our static data and the live feed come from different generations, fall
// back to route + service day + start time, which is stable.

import type { Pattern } from '@/data/types';
import type { RtAllResponse, RtTripUpdate, RtVehicle } from '@/data/realtimeTypes';
import { isTripCancellationAlert } from './alerts';

export type TripRef = { tripId: string; routeId: string; serviceDay: string; startSec: number };

const keyOf = (routeId?: string, startDate?: string, startSec?: number) =>
  routeId && startSec !== undefined ? `${routeId}|${startDate ?? ''}|${startSec}` : undefined;

export type RealtimeIndex = {
  tripUpdate(t: TripRef): RtTripUpdate | undefined;
  vehicle(t: TripRef): RtVehicle | undefined;
  /**
   * Trip ids cancelled by a per-trip "Canceled" alert. BC Transit often
   * announces a cancellation only as an alert (sample: 10 alerts, 2 canceled
   * trip updates). Matched by tripId only: alerts carry no route or start time.
   */
  canceledByAlert: ReadonlySet<string>;
  vehicles: RtVehicle[];
  data: RtAllResponse;
};

function build<T extends { tripId?: string; routeId?: string; startDate?: string; startSec?: number }>(
  items: T[],
) {
  const byId = new Map<string, T>();
  const byKey = new Map<string, T>();
  const byKeyNoDate = new Map<string, T | null>(); // null = ambiguous
  for (const it of items) {
    if (it.tripId) byId.set(it.tripId, it);
    const k = keyOf(it.routeId, it.startDate, it.startSec);
    if (k) byKey.set(k, it);
    const k2 = keyOf(it.routeId, undefined, it.startSec);
    if (k2) byKeyNoDate.set(k2, byKeyNoDate.has(k2) ? null : it);
  }
  return (t: TripRef): T | undefined =>
    byId.get(t.tripId) ??
    byKey.get(keyOf(t.routeId, t.serviceDay, t.startSec)!) ??
    byKey.get(keyOf(t.routeId, undefined, t.startSec)!) ??
    byKeyNoDate.get(keyOf(t.routeId, undefined, t.startSec)!) ??
    undefined;
}

export function indexRealtime(data: RtAllResponse): RealtimeIndex {
  return {
    tripUpdate: build(data.tripUpdates),
    vehicle: build(data.vehicles),
    canceledByAlert: new Set(
      data.alerts.filter(isTripCancellationAlert).flatMap((a) => a.entities.map((e) => e.tripId!)),
    ),
    vehicles: data.vehicles,
    data,
  };
}

/** GTFS stop_sequence → index in the pattern (see Pattern.stopSeq). */
export function seqToIndex(p: Pattern, seq: number): number {
  if (p.stopSeq) return p.stopSeq.indexOf(seq);
  return seq >= 1 && seq <= p.stopIds.length ? seq - 1 : -1;
}

/**
 * Pattern index for a realtime stop reference. Prefer stop_sequence (exact,
 * even on loops); fall back to the first occurrence of stopId at or after
 * `fromIndex`.
 */
export function rtStopIndex(p: Pattern, ref: { seq?: number; stopId?: string }, fromIndex = 0): number {
  if (ref.seq !== undefined) {
    const i = seqToIndex(p, ref.seq);
    if (i >= 0 && (!ref.stopId || p.stopIds[i] === ref.stopId)) return i;
  }
  if (ref.stopId) {
    for (let i = Math.max(0, fromIndex); i < p.stopIds.length; i++) if (p.stopIds[i] === ref.stopId) return i;
  }
  return -1;
}
