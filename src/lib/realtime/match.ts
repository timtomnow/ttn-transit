// Find the live trip update / vehicle for a scheduled trip.
//
// Match on tripId first. trip_ids change when the static feed is regenerated,
// so if our static data and the live feed come from different generations, fall
// back to route + service day + start time, which is stable.
//
// A trip_id is the SAME on every day the trip runs, so every match must also
// agree on the service day (realtime start_date). Otherwise today's prediction
// gets copied onto tomorrow's run of the trip ("1440 min early").

import type { Pattern } from '@/data/types';
import type { RtAllResponse, RtTripUpdate, RtVehicle } from '@/data/realtimeTypes';
import type { RtAlert } from '@/data/realtimeTypes';
import { isTripCancellationAlert } from './alerts';

export type TripRef = { tripId: string; routeId: string; serviceDay: string; startSec: number };

const keyOf = (routeId?: string, startDate?: string, startSec?: number) =>
  routeId && startSec !== undefined ? `${routeId}|${startDate ?? ''}|${startSec}` : undefined;

export type RealtimeIndex = {
  tripUpdate(t: TripRef): RtTripUpdate | undefined;
  vehicle(t: TripRef): RtVehicle | undefined;
  /**
   * Trip id → active periods of the per-trip "Canceled" alerts naming it.
   * BC Transit often announces a cancellation only as an alert (sample: 10
   * alerts, 2 canceled trip updates). Alerts carry no date, so callers must
   * check the trip's run overlaps a period (see canceledByAlertAt).
   */
  canceledByAlert: ReadonlyMap<string, RtAlert['periods'][]>;
  vehicles: RtVehicle[];
  data: RtAllResponse;
};

function build<T extends { tripId?: string; routeId?: string; startDate?: string; startSec?: number }>(
  items: T[],
) {
  const byId = new Map<string, T[]>();
  const byKey = new Map<string, T>();
  const byKeyNoDate = new Map<string, T | null>(); // null = ambiguous
  for (const it of items) {
    if (it.tripId) byId.set(it.tripId, [...(byId.get(it.tripId) ?? []), it]);
    const k = keyOf(it.routeId, it.startDate, it.startSec);
    if (k) byKey.set(k, it);
    const k2 = keyOf(it.routeId, undefined, it.startSec);
    if (k2) byKeyNoDate.set(k2, byKeyNoDate.has(k2) ? null : it);
  }
  // An item with no start_date can't be pinned to a day; accept it (the feed
  // only describes trips running around now). BC Transit always sends one.
  const sameDay = (it: T | null | undefined, t: TripRef) =>
    it && (it.startDate === undefined || it.startDate === t.serviceDay) ? it : undefined;
  return (t: TripRef): T | undefined =>
    byId.get(t.tripId)?.find((it) => sameDay(it, t)) ??
    byKey.get(keyOf(t.routeId, t.serviceDay, t.startSec)!) ??
    byKey.get(keyOf(t.routeId, undefined, t.startSec)!) ??
    sameDay(byKeyNoDate.get(keyOf(t.routeId, undefined, t.startSec)!), t) ??
    undefined;
}

/** Is this run of the trip (start…end, unix ms) cancelled by an alert active then? */
export function canceledByAlertAt(rt: RealtimeIndex, tripId: string, startMs: number, endMs: number): boolean {
  return !!rt.canceledByAlert
    .get(tripId)
    ?.some(
      (periods) =>
        !periods.length ||
        periods.some((p) => (p.start === undefined || p.start <= endMs) && (p.end === undefined || startMs < p.end)),
    );
}

export function indexRealtime(data: RtAllResponse): RealtimeIndex {
  return {
    tripUpdate: build(data.tripUpdates),
    vehicle: build(data.vehicles),
    canceledByAlert: data.alerts.filter(isTripCancellationAlert).reduce((m, a) => {
      for (const e of a.entities) m.set(e.tripId!, [...(m.get(e.tripId!) ?? []), a.periods]);
      return m;
    }, new Map<string, RtAlert['periods'][]>()),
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
