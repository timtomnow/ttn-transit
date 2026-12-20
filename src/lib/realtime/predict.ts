// Merge realtime predictions onto scheduled times (GTFS-Realtime semantics).

import type { Pattern } from '@/data/types';
import type { RtTripUpdate, RtVehicle } from '@/data/realtimeTypes';
import { arrOffset, depOffset } from '@/lib/schedule/context';
import { rtStopIndex } from './match';

export type PredictionKind =
  /** Realtime prediction available. */
  | 'live'
  /** No realtime for this trip: timetable only. */
  | 'scheduled'
  /**
   * The trip should be running (or about to start) but no bus is tracked on
   * it and the feed predicts no real deviation: timetable only, with a
   * warning. It may be cancelled without notice, or its bus isn't signed in.
   */
  | 'unassigned'
  | 'canceled'
  /** The bus won't stop here on this trip. */
  | 'skipped'
  /** The bus has already gone by this stop. */
  | 'passed'
  /** The feed explicitly has no data for this stop: timetable only. */
  | 'nodata';

export type Prediction = {
  kind: PredictionKind;
  scheduledAt: number;
  /** Best estimate: realtime when kind is 'live', else the scheduled time. */
  at: number;
  /** Seconds late (+) / early (−). Only for 'live'. */
  delaySec?: number;
};

/** Everything needed to compute any stop's scheduled time on one trip. */
export type TripTiming = {
  pattern: Pattern;
  timing: number;
  startSec: number;
  /** Unix ms of the trip's service-day start. */
  dayStartMs: number;
};

export function scheduledAt(t: TripTiming, index: number, which: 'arr' | 'dep'): number {
  const off = which === 'arr' ? arrOffset(t.pattern, t.timing, index) : depOffset(t.pattern, t.timing, index);
  return t.dayStartMs + (t.startSec + off) * 1000;
}

type Located = { index: number; stu: RtTripUpdate['stops'][number] };

/** Stop time updates mapped onto pattern indexes, in travel order. */
function locate(t: TripTiming, tu: RtTripUpdate): Located[] {
  const out: Located[] = [];
  let from = 0;
  for (const stu of tu.stops) {
    const index = rtStopIndex(t.pattern, stu, from);
    if (index < 0) continue;
    out.push({ index, stu });
    from = index;
  }
  return out.sort((a, b) => a.index - b.index);
}

/** Delay (s) implied by a stop time update, from its absolute time if given. */
function delayOf(t: TripTiming, l: Located, which: 'arr' | 'dep'): number | undefined {
  const time = which === 'dep' ? (l.stu.dep ?? l.stu.arr) : (l.stu.arr ?? l.stu.dep);
  if (time !== undefined) return Math.round((time - scheduledAt(t, l.index, which)) / 1000);
  return l.stu.delay;
}

/**
 * Predicted arrival ('arr') or departure ('dep') at stop `index` of a trip.
 *
 * - Canceled trip → 'canceled'.
 * - An update for this exact stop wins: skipped → 'skipped', NO_DATA → 'nodata'.
 * - Otherwise the delay of the nearest earlier update carries forward
 *   (GTFS-RT propagation). A NO_DATA update stops propagation.
 * - Stops before the first update have already been served → 'passed'. The
 *   vehicle's own position is used too (if it's past the stop, it's passed).
 * - A trip-level delay with no stop updates applies to every stop.
 */
export function predictAt(
  t: TripTiming,
  index: number,
  which: 'arr' | 'dep',
  tu: RtTripUpdate | undefined,
  vehicleIndex?: number,
): Prediction {
  const sched = scheduledAt(t, index, which);
  const scheduled: Prediction = { kind: 'scheduled', scheduledAt: sched, at: sched };
  const live = (delaySec: number): Prediction => ({
    kind: 'live',
    scheduledAt: sched,
    at: sched + delaySec * 1000,
    delaySec,
  });

  if (tu?.canceled) return { ...scheduled, kind: 'canceled' };
  const passed = vehicleIndex !== undefined && vehicleIndex > index;
  if (!tu) return passed ? { ...scheduled, kind: 'passed' } : scheduled;

  const located = locate(t, tu);
  if (!located.length) {
    if (passed) return { ...scheduled, kind: 'passed' };
    return tu.delay !== undefined ? live(tu.delay) : scheduled;
  }

  const exact = located.find((l) => l.index === index);
  if (exact) {
    if (exact.stu.skipped) return { ...scheduled, kind: 'skipped' };
    if (exact.stu.noData) return { ...scheduled, kind: 'nodata' };
    const d = delayOf(t, exact, which);
    return d !== undefined ? live(d) : scheduled;
  }

  if (index < located[0].index || passed) return { ...scheduled, kind: 'passed' };

  // Nearest earlier update that carries a delay (skipped stops don't).
  for (let k = located.length - 1; k >= 0; k--) {
    const l = located[k];
    if (l.index > index || l.stu.skipped) continue;
    if (l.stu.noData) return { ...scheduled, kind: 'nodata' };
    const d = delayOf(t, l, 'dep');
    if (d !== undefined) return live(d);
  }
  return scheduled;
}

/** Index of the stop the vehicle is at or heading to, on this pattern. */
export function vehicleStopIndex(p: Pattern, v: RtVehicle | undefined): number | undefined {
  if (!v || (v.stopSeq === undefined && !v.stopId)) return undefined;
  const i = rtStopIndex(p, { seq: v.stopSeq, stopId: v.stopId });
  if (i < 0) return undefined;
  // IN_TRANSIT_TO / INCOMING_AT stop i means stops before i are done. STOPPED_AT
  // i means the bus is at i. Either way, stops < i are passed.
  return i;
}
