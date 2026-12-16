// Attach realtime to schedule-engine results (stop departures, trip options).

import type { Pattern, RouteFile } from '@/data/types';
import type { RtTripUpdate, RtVehicle } from '@/data/realtimeTypes';
import type { ScheduledStopEvent } from '@/lib/schedule/departures';
import type { TripOption } from '@/lib/schedule/tripOptions';
import type { ScheduleContext } from '@/lib/schedule/context';
import { canceledByAlertAt, type RealtimeIndex } from './match';
import { predictAt, vehicleStopIndex, type Prediction, type TripTiming } from './predict';
import { vehicleProgress, type VehicleProgress } from './progress';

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

/**
 * Honest "Live" labels: BC Transit's feed carries predictions for trips that
 * haven't started yet, which mostly just restate the timetable. A trip with no
 * tracked bus that hasn't started stays 'scheduled', unless the feed predicts
 * a real deviation (≥ 1 min, e.g. the bus's previous trip is running late).
 */
function honest(p: Prediction, tracked: boolean, tripStartMs: number, now: number): Prediction {
  if (p.kind !== 'live' || tracked || tripStartMs <= now) return p;
  if (Math.abs(p.delaySec ?? 0) >= 60) return p;
  return { kind: 'scheduled', scheduledAt: p.scheduledAt, at: p.scheduledAt };
}

function tripContext(ctx: ScheduleContext, rt: RealtimeIndex | undefined, t: TripLike, dayStartMs: number) {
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
  return { timing, tu, vIndex, live, tripStartMs };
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
  const c = tripContext(ctx, rt, ev, dayStartMs);
  if (!c) return { ...ev, canceled: false, prediction: { kind: 'scheduled', scheduledAt: ev.at, at: ev.at } };
  const p = predictAt(c.timing, ev.stopIndex, 'dep', c.tu, c.vIndex);
  return { ...ev, ...c.live, prediction: honest(p, !!c.live.vehicle, c.tripStartMs, now) };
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
  const c = tripContext(ctx, rt, o, dayStartMs);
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
      prediction: honest(predictAt(c.timing, o.board.index, 'dep', c.tu, c.vIndex), !!c.live.vehicle, c.tripStartMs, now),
    },
    alight: {
      ...o.alight,
      prediction: honest(predictAt(c.timing, o.alight.index, 'arr', c.tu, c.vIndex), !!c.live.vehicle, c.tripStartMs, now),
    },
  };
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
