// Explore screens (plan.md Phase 6): live summaries per route, the next bus at
// each stop along a route, and a route's cancelled trips. Pure.

import type { Pattern, TripRow } from '@/data/types';
import type { RtAlert, RtVehicle } from '@/data/realtimeTypes';
import { departuresAt, type ScheduleContext } from '@/lib/schedule';
import { runsOn } from '@/lib/schedule/context';
import { addDaysYmd, gtfsTimeToMs, localParts, localToMs, serviceDayStartMs } from '@/lib/time';
import { alertsFor, isAlertActive, isTripCancellationAlert } from './alerts';
import type { RealtimeIndex } from './match';
import { isUnassigned, isUpcoming, liveStopEvent, locateVehicle, type LiveStopEvent } from './merge';

/**
 * A bus reporting a position but no trip and no route. Often between trips
 * or going to/from the garage, but sometimes in service without being signed
 * in to its trip (seen 2026-12-20). Maps draw these as "*" and never count
 * them as a route's buses.
 */
export const isTripless = (v: Pick<RtVehicle, 'tripId' | 'routeId'>) => !v.tripId && !v.routeId;

/** Split buses into those on a route and the trip-less ones ("*"). */
export function splitTripless(vehicles: readonly RtVehicle[]): { onRoutes: RtVehicle[]; tripless: RtVehicle[] } {
  return { onRoutes: vehicles.filter((v) => !isTripless(v)), tripless: vehicles.filter(isTripless) };
}

/**
 * Trip-less buses near a map's area: inside `bounds` grown by `marginM`
 * (so a route map doesn't list a "*" bus in another town).
 */
export function triplessNear(
  vehicles: readonly RtVehicle[],
  bounds: [[number, number], [number, number]] | null | undefined,
  marginM = 1000,
): RtVehicle[] {
  if (!bounds) return [];
  const [[w, s], [e, n]] = bounds;
  const dLat = marginM / 111_320;
  const dLon = marginM / (111_320 * Math.cos((((s + n) / 2) * Math.PI) / 180));
  return vehicles.filter(
    (v) => isTripless(v) && v.lat >= s - dLat && v.lat <= n + dLat && v.lon >= w - dLon && v.lon <= e + dLon,
  );
}

/**
 * Live buses to draw when only some routes are shown (`shown` = null: every
 * route). Trip-less buses ("*") always show; a bus on an unknown route only
 * when every route does.
 */
export function busesOnRoutes(vehicles: readonly RtVehicle[], shown: ReadonlySet<string> | null): RtVehicle[] {
  return shown ? vehicles.filter((v) => isTripless(v) || (!!v.routeId && shown.has(v.routeId))) : [...vehicles];
}

/**
 * Where a live bus is, in words: "At X · to Y", "Between X and Y · to Y", or
 * "Live bus, trip unknown" when it can't be tied to a scheduled trip.
 */
export function describeBusPosition(
  ctx: ScheduleContext | undefined,
  bus: RtVehicle,
  stopName: (stopId: string) => string | undefined,
): string {
  if (isTripless(bus)) {
    return 'A bus with no trip in the live feed (*): it may be between trips, going to or from the garage, or running without being signed in.';
  }
  const loc = ctx ? locateVehicle(ctx, bus) : null;
  if (!loc?.progress) return 'Live bus, trip unknown';
  const p = loc.progress;
  const name = (i: number) => stopName(loc.pattern.stopIds[i]);
  const where = p.atStop ? `At ${name(p.prevIndex)}` : `Between ${name(p.prevIndex)} and ${name(p.nextIndex)}`;
  return `${where} · to ${loc.pattern.headsign}`;
}

/** Live buses per route id. */
export function busesByRoute(vehicles: readonly RtVehicle[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const v of vehicles) if (v.routeId) out.set(v.routeId, (out.get(v.routeId) ?? 0) + 1);
  return out;
}

/**
 * Active alerts per route (route-wide, route-at-stop and system-wide alerts).
 * Per-trip cancellation alerts name only a trip id, so they can't be counted
 * here without every route's timetable; the route page lists them instead.
 */
export function alertCountsByRoute(
  alerts: readonly RtAlert[],
  routeIds: readonly string[],
  now: number,
): Map<string, number> {
  return new Map(routeIds.map((id) => [id, alertsFor(alerts, { routeIds: [id] }, now).length]));
}

/** How far back to look, so a late bus still shows as "due". */
const LOOKBACK_MS = 30 * 60_000;

/**
 * The next bus at each of these stops on one route + direction, live where
 * possible. Keyed by stop id; stops with no more service are absent.
 */
export function nextByStop(
  ctx: ScheduleContext,
  rt: RealtimeIndex | undefined,
  opts: { routeId: string; directionId: 0 | 1; stopIds: readonly string[]; now: number },
): Map<string, LiveStopEvent> {
  const out = new Map<string, LiveStopEvent>();
  for (const stopId of new Set(opts.stopIds)) {
    const next = departuresAt(ctx, stopId, {
      routeIds: [opts.routeId],
      directionId: opts.directionId,
      from: opts.now - LOOKBACK_MS,
      limit: 6,
      // The route's last stop: when the bus gets in (you can't board there,
      // but it's still the answer to "when does it reach this stop?").
      includeTerminating: true,
    })
      .map((e) => liveStopEvent(ctx, rt, e, opts.now))
      .filter((e) => isUpcoming(e.prediction, opts.now) && e.prediction.kind !== 'canceled')
      .sort((a, b) => a.prediction.at - b.prediction.at)[0];
    if (next) out.set(stopId, next);
  }
  return out;
}

export type Cancellation = {
  tripId: string;
  routeId: string;
  directionId: 0 | 1;
  headsign: string;
  serviceDay: string;
  /** Scheduled start and end of the trip, unix ms. */
  startAt: number;
  endAt: number;
};

/**
 * Cancelled trips on a route that haven't finished yet (up to `aheadMs` out),
 * from canceled trip updates and per-trip "Canceled" alerts, soonest first.
 */
export function routeCancellations(
  ctx: ScheduleContext,
  rt: RealtimeIndex | undefined,
  routeId: string,
  now: number,
  aheadMs = 24 * 3600_000,
): Cancellation[] {
  const file = ctx.routes.get(routeId);
  if (!file || !rt) return [];

  const byTripId = new Map<string, { p: Pattern; row: TripRow }>();
  for (const p of file.patterns) for (const row of p.trips) byTripId.set(row[3], { p, row });

  // `day`: the trip update's service date. `periods`: an alert's active
  // periods, which say which day it means (alerts carry no date).
  type Cand = { hit: { p: Pattern; row: TripRow }; day?: string; periods?: RtAlert['periods'] };
  const cands: Cand[] = [];
  for (const tu of rt.data.tripUpdates) {
    if (!tu.canceled) continue;
    let hit = tu.tripId ? byTripId.get(tu.tripId) : undefined;
    // Static and live feeds from different generations: fall back to start time.
    if (!hit && tu.routeId === routeId && tu.startSec !== undefined) {
      for (const p of file.patterns) {
        if (tu.directionId !== undefined && p.directionId !== tu.directionId) continue;
        const row = p.trips.find((r) => r[0] === tu.startSec);
        if (row) {
          hit = { p, row };
          break;
        }
      }
    }
    if (hit) cands.push({ hit, day: tu.startDate });
  }
  for (const a of rt.data.alerts) {
    if (!isTripCancellationAlert(a) || !isAlertActive(a, now)) continue;
    for (const e of a.entities) {
      const hit = byTripId.get(e.tripId!);
      if (hit) cands.push({ hit, periods: a.periods });
    }
  }

  const today = localParts(now).ymd;
  const out = new Map<string, Cancellation>();
  const overlaps = (periods: RtAlert['periods'] | undefined, start: number, end: number) =>
    !periods?.length || periods.some((p) => (p.start === undefined || p.start <= end) && (p.end === undefined || start < p.end));
  for (const { hit, day, periods } of cands) {
    const [startSec, timing, serviceId, tripId] = hit.row;
    const arr = hit.p.timings[timing].arr;
    const days = day ? [day] : [addDaysYmd(today, -1), today, addDaysYmd(today, 1)];
    for (const ymd of days) {
      if (!day && !runsOn(ctx, serviceId, ymd)) continue;
      const startAt = gtfsTimeToMs(ymd, startSec);
      const endAt = gtfsTimeToMs(ymd, startSec + arr[arr.length - 1]);
      if (endAt < now || startAt > now + aheadMs || !overlaps(periods, startAt, endAt)) continue;
      const key = `${tripId}|${ymd}`;
      if (!out.has(key)) {
        out.set(key, {
          tripId,
          routeId,
          directionId: hit.p.directionId,
          headsign: hit.p.headsign,
          serviceDay: ymd,
          startAt,
          endAt,
        });
      }
    }
  }
  return [...out.values()].sort((a, b) => a.startAt - b.startAt);
}

/** Same shape as a cancellation: which run of which trip. */
export type UnassignedTrip = Cancellation;

/**
 * Trips on a route that should be running now (or start within a few
 * minutes) but have no bus tracked on them, soonest first. Empty without
 * fresh live data: then nobody can tell.
 */
export function routeUnassigned(
  ctx: ScheduleContext,
  rt: RealtimeIndex | undefined,
  routeId: string,
  now: number,
): UnassignedTrip[] {
  const file = ctx.routes.get(routeId);
  if (!file || !rt) return [];
  const today = localParts(now).ymd;
  const out: UnassignedTrip[] = [];
  for (const ymd of [addDaysYmd(today, -1), today]) {
    const dayStartMs = serviceDayStartMs(ymd);
    for (const p of file.patterns) {
      for (const [startSec, timing, serviceId, tripId] of p.trips) {
        const t = p.timings[timing].arr;
        const startAt = gtfsTimeToMs(ymd, startSec);
        const endAt = gtfsTimeToMs(ymd, startSec + t[t.length - 1]);
        // Cheap window check first; isUnassigned applies the exact rule.
        if (endAt < now || startAt > now + 10 * 60_000 || !runsOn(ctx, serviceId, ymd)) continue;
        const trip = { tripId, routeId, patternId: p.id, serviceDay: ymd, startSec, timing };
        if (!isUnassigned(ctx, rt, trip, dayStartMs, now)) continue;
        out.push({ tripId, routeId, directionId: p.directionId, headsign: p.headsign, serviceDay: ymd, startAt, endAt });
      }
    }
  }
  return out.sort((a, b) => a.startAt - b.startAt);
}

/**
 * Departures at a stop on one calendar day (Nanaimo local date, 'YYYYMMDD'),
 * soonest first. Today: from now on (late buses stay a little while), with
 * live predictions. Other days: the timetable, scheduled only. Calendar day,
 * not service day, so "Tomorrow" means what riders expect (a 12:20 am bus is
 * tomorrow's).
 */
export function stopDay(
  ctx: ScheduleContext,
  rt: RealtimeIndex | undefined,
  stopId: string,
  ymd: string,
  now: number,
): LiveStopEvent[] {
  const today = localParts(now).ymd === ymd;
  const from = today ? now - LOOKBACK_MS : localToMs(ymd, 0);
  return departuresAt(ctx, stopId, { from, limit: 600, maxDays: 2 })
    .map((e) => liveStopEvent(ctx, today ? rt : undefined, e, now))
    .filter((e) => localParts(e.at).ymd === ymd && (!today || isUpcoming(e.prediction, now)))
    .sort((a, b) => a.prediction.at - b.prediction.at);
}

/** 'Fairview - to Downtown' on route 'Fairview' → 'to Downtown'. */
export function shortHeadsign(headsign: string, routeLong: string): string {
  const prefix = `${routeLong} - `;
  return headsign.toLowerCase().startsWith(prefix.toLowerCase()) ? headsign.slice(prefix.length) : headsign;
}

/**
 * Route id → the headsigns of buses you can board at this stop (not ones that
 * end here), most frequent first. For the stop page's route legend.
 */
export function boardableHeadsigns(ctx: ScheduleContext, stopId: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const file of ctx.routes.values()) {
    const counts = new Map<string, number>();
    for (const p of file.patterns) {
      const boardable = p.stopIds.some((s, k) => s === stopId && k < p.stopIds.length - 1);
      if (!boardable) continue;
      counts.set(p.headsign, (counts.get(p.headsign) ?? 0) + p.trips.length);
    }
    if (counts.size) out.set(file.routeId, [...counts].sort((a, b) => b[1] - a[1]).map(([h]) => h));
  }
  return out;
}
