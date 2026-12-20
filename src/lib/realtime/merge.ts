// Attach realtime to schedule-engine results (stop departures, trip options).

import type { Pattern, RouteFile } from '@/data/types';
import type { RtTripUpdate, RtVehicle } from '@/data/realtimeTypes';
import type { ScheduledStopEvent } from '@/lib/schedule/departures';
import type { TripOption } from '@/lib/schedule/tripOptions';
import type { ScheduleContext } from '@/lib/schedule/context';
import { canceledByAlertAt, type RealtimeIndex } from './match';
import { predictAt, scheduledAt, vehicleStopIndex, type Prediction, type TripTiming } from './predict';
import { vehicleProgress, type VehicleProgress } from './progress';
import { LIVE_MAX_AGE_SEC } from './status';

const patternCache = new WeakMap<RouteFile, Map<string, Pattern>>();

export function findPattern(ctx: ScheduleContext, routeId: string, patternId: string): Pattern | undefined {
  const file = ctx.routes.get(routeId);
  if (!file) return undefined;
  let map = patternCache.get(file);
  if (!map) {
    map = new Map(file.patterns.map((p) => [p.id, p]));
    patternCache.set(file, map);
  }
  return map.get(patternId);
}

type TripLike = Pick<
  ScheduledStopEvent,
  'tripId' | 'routeId' | 'patternId' | 'serviceDay' | 'startSec' | 'timing'
>;

export type LiveTrip = {
  vehicle?: RtVehicle;
  progress?: VehicleProgress | null;
  canceled: boolean;
};

/** From this long before its start, a trip with no tracked bus is "no bus assigned". */
export const UNASSIGNED_LEAD_MS = 3 * 60_000;

/** A predicted deviation at least this big (s) is real even without a tracked bus. */
const REAL_DEVIATION_S = 60;

/**
 * Is the vehicle feed fresh enough to say a trip has no bus? A stale copy
 * might predate the bus signing in to its trip.
 */
export function vehiclesFresh(rt: RealtimeIndex | undefined, now: number): boolean {
  const m = rt?.data.meta.vehicles;
  if (!m || 'error' in m || m.stale) return false;
  const ts = m.feedTs ?? m.fetchedAt;
  return now - ts <= LIVE_MAX_AGE_SEC * 1000;
}

type Assignment = {
  tracked: boolean;
  /** The trip runs (or starts within UNASSIGNED_LEAD_MS) now, and the feed is fresh. */
  due: boolean;
};

/**
 * Honest "Live" labels. "Live" means a tracked bus, or a real predicted
 * deviation (≥ 1 min, e.g. the bus's previous trip is running late).
 * BC Transit's feed carries zero-delay trip updates for trips with no bus at
 * all, which only restate the timetable (and drop stops as the clock passes
 * them), so those are never Live:
 * - not due yet → 'scheduled';
 * - due (about to start or running) → 'unassigned' ("No bus assigned"), the
 *   same with no trip update at all.
 */
function honest(p: Prediction, a: Assignment): Prediction {
  if (a.tracked) return p;
  if (p.kind !== 'live' && p.kind !== 'scheduled' && p.kind !== 'nodata') return p;
  if (p.kind === 'live' && Math.abs(p.delaySec ?? 0) >= REAL_DEVIATION_S) return p;
  const kind = a.due ? 'unassigned' : p.kind === 'live' ? 'scheduled' : p.kind;
  return { kind, scheduledAt: p.scheduledAt, at: p.scheduledAt };
}

function tripContext(ctx: ScheduleContext, rt: RealtimeIndex | undefined, t: TripLike, dayStartMs: number, now: number) {
  const pattern = findPattern(ctx, t.routeId, t.patternId);
  if (!pattern) return null;
  const timing: TripTiming = { pattern, timing: t.timing, startSec: t.startSec, dayStartMs };
  const feedTu = rt?.tripUpdate(t);
  const tripStartMs = dayStartMs + t.startSec * 1000;
  const arr = pattern.timings[t.timing].arr;
  const tripEndMs = tripStartMs + arr[arr.length - 1] * 1000;
  // A cancellation announced only by alert counts too, for the day it's active.
  const tu: RtTripUpdate | undefined =
    rt && canceledByAlertAt(rt, t.tripId, tripStartMs, tripEndMs) && !feedTu?.canceled
      ? { ...(feedTu ?? { tripId: t.tripId, routeId: t.routeId, stops: [] }), canceled: true }
      : feedTu;
  const vehicle = rt?.vehicle(t);
  const vIndex = vehicleStopIndex(pattern, vehicle);
  const shape = ctx.routes.get(t.routeId)?.shapes[pattern.shapeId];
  const live: LiveTrip = {
    vehicle,
    progress: vehicle ? vehicleProgress(vehicle, pattern, shape) : undefined,
    canceled: !!tu?.canceled,
  };
  const assignment: Assignment = {
    tracked: !!vehicle,
    due:
      !!rt &&
      !live.canceled &&
      now >= tripStartMs - UNASSIGNED_LEAD_MS &&
      now <= tripEndMs &&
      vehiclesFresh(rt, now),
  };
  return { timing, tu, vIndex, live, assignment };
}

export type LiveStopEvent = ScheduledStopEvent & LiveTrip & { prediction: Prediction };

/** A departure at a stop, with its live prediction and bus position. */
export function liveStopEvent(
  ctx: ScheduleContext,
  rt: RealtimeIndex | undefined,
  ev: ScheduledStopEvent,
  now: number,
): LiveStopEvent {
  const dayStartMs = ev.at - ev.sec * 1000;
  const c = tripContext(ctx, rt, ev, dayStartMs, now);
  if (!c) return { ...ev, canceled: false, prediction: { kind: 'scheduled', scheduledAt: ev.at, at: ev.at } };
  const p = predictAt(c.timing, ev.stopIndex, 'dep', c.tu, c.vIndex);
  return { ...ev, ...c.live, prediction: honest(p, c.assignment) };
}

export type LiveTripOption = TripOption &
  LiveTrip & {
    board: TripOption['board'] & { prediction: Prediction };
    alight: TripOption['alight'] & { prediction: Prediction };
  };

/** A trip option with live board/alight predictions and bus position. */
export function liveTripOption(
  ctx: ScheduleContext,
  rt: RealtimeIndex | undefined,
  o: TripOption,
  now: number,
): LiveTripOption {
  const dayStartMs = o.board.at - o.board.sec * 1000;
  const c = tripContext(ctx, rt, o, dayStartMs, now);
  const fallback = (s: TripOption['board']): Prediction => ({ kind: 'scheduled', scheduledAt: s.at, at: s.at });
  if (!c) {
    return {
      ...o,
      canceled: false,
      board: { ...o.board, prediction: fallback(o.board) },
      alight: { ...o.alight, prediction: fallback(o.alight) },
    };
  }
  return {
    ...o,
    ...c.live,
    board: {
      ...o.board,
      prediction: honest(predictAt(c.timing, o.board.index, 'dep', c.tu, c.vIndex), c.assignment),
    },
    alight: {
      ...o.alight,
      prediction: honest(predictAt(c.timing, o.alight.index, 'arr', c.tu, c.vIndex), c.assignment),
    },
  };
}

/**
 * Is this run of a trip due now with no bus on it ("No bus assigned")? Same
 * rule as the stop labels, judged at the next stop it hasn't passed.
 */
export function isUnassigned(
  ctx: ScheduleContext,
  rt: RealtimeIndex | undefined,
  t: TripLike,
  dayStartMs: number,
  now: number,
): boolean {
  const c = tripContext(ctx, rt, t, dayStartMs, now);
  if (!c || c.assignment.tracked || !c.assignment.due) return false;
  const n = c.timing.pattern.stopIds.length;
  let index = 0;
  while (index < n - 1 && scheduledAt(c.timing, index, 'dep') < now) index++;
  for (; index < n; index++) {
    const p = predictAt(c.timing, index, 'dep', c.tu, c.vIndex);
    if (p.kind !== 'passed') return honest(p, c.assignment).kind === 'unassigned';
  }
  return false;
}

/**
 * The pattern a live vehicle is running, and where it is on it. Matches by
 * tripId, else by route + start time (+ direction). Null when the bus can't be
 * tied to a scheduled trip ("live bus, trip unknown").
 */
export function locateVehicle(
  ctx: ScheduleContext,
  v: RtVehicle,
): { pattern: Pattern; progress: VehicleProgress | null } | null {
  const file = v.routeId ? ctx.routes.get(v.routeId) : undefined;
  if (!file) return null;
  const byId = v.tripId ? file.patterns.find((p) => p.trips.some((r) => r[3] === v.tripId)) : undefined;
  const pattern =
    byId ??
    (v.startSec !== undefined
      ? file.patterns.find(
          (p) =>
            (v.directionId === undefined || p.directionId === v.directionId) &&
            p.trips.some((r) => r[0] === v.startSec),
        )
      : undefined);
  if (!pattern) return null;
  return { pattern, progress: vehicleProgress(v, pattern, file.shapes[pattern.shapeId]) };
}

/** Still worth showing: not passed and not long gone (late buses stay visible). */
export function isUpcoming(p: Prediction, now: number, graceMs = 30_000): boolean {
  if (p.kind === 'passed') return false;
  return p.at >= now - graceMs;
}
