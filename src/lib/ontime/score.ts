// On-time scoring (Phase 13). Pure: one service day's bus sightings + the
// timetable → per-stop/hour, per-trip and coverage results.
//
// A sighting row is the first and last time a bus on a trip was seen heading
// to (or stopped at) a stop sequence. For each timed stop k, the bus left k
// after the last sighting at or before k and before the first sighting past
// k; the departure is taken as the middle of that gap (±1 min with a
// once-a-minute collector). The final stop uses the first STOPPED_AT
// sighting there, as an arrival. Compared with the timetable:
//   early   more than 3 min early      (delay < −180 s)
//   on time 3 min early … 5 min late    (−180 s ≤ delay ≤ 300 s)
//   late    more than 5 min late       (delay > 300 s)
// Owner's decision, 2026-12-17 (plan.md §8 #14).

import type { Pattern } from '@/data/types';
import { arrOffset, depOffset, runsOn, type ScheduleContext } from '@/lib/schedule/context';
import { seqToIndex } from '@/lib/realtime/match';
import { gtfsTimeToMs, localParts } from '@/lib/time';

export const EARLY_LIMIT_S = -180;
export const LATE_LIMIT_S = 300;
/** Anything further off than this is a bad match, not a measurement. */
export const MAX_ABS_DELAY_S = 3600;

export type Verdict = 'early' | 'onTime' | 'late';
export function classify(delayS: number): Verdict {
  return delayS < EARLY_LIMIT_S ? 'early' : delayS > LATE_LIMIT_S ? 'late' : 'onTime';
}

/** From ontime_export. Times are unix ms. */
export type ObsRow = { r: string; dir: number; s: number; q: number; st: string; first: number; last: number; x: boolean };
export type CanceledRow = { r: string; dir: number; s: number };
export type DayInput = {
  /** Service day, YYYY-MM-DD. */
  day: string;
  obs: readonly ObsRow[];
  canceled: readonly CanceledRow[];
  watched: readonly string[];
  /** Whether the schedule data's calendar covers this day (else "scheduled" is unknown). */
  scheduleCovers: boolean;
};

type Counts = { n: number; early: number; onTime: number; late: number; sum: number; max: number };
export type DailyRow = Counts & { r: string; st: string; h: number };
export type TripRow = Counts & { r: string; dir: number; s: number; hs: string };
export type CoverageRow = { r: string; scheduled: number | null; observed: number; canceled: number };
export type DayScore = { daily: DailyRow[]; trips: TripRow[]; coverage: CoverageRow[] };

const empty = (): Counts => ({ n: 0, early: 0, onTime: 0, late: 0, sum: 0, max: 0 });
function add(c: Counts, delay: number) {
  c.n++;
  c[classify(delay)]++;
  c.sum += delay;
  c.max = c.n === 1 ? delay : Math.max(c.max, delay);
}

/** The scheduled trip a sighting group belongs to: same route, direction and start time. */
function findTrip(ctx: ScheduleContext, r: string, dir: number, s: number, ymd: string) {
  const file = ctx.routes.get(r);
  if (!file) return undefined;
  let fallback: { p: Pattern; timing: number } | undefined;
  for (const p of file.patterns) {
    if (p.directionId !== dir) continue;
    for (const [startSec, timing, serviceId] of p.trips) {
      if (startSec !== s) continue;
      if (runsOn(ctx, serviceId, ymd)) return { p, timing };
      fallback ??= { p, timing }; // the calendar may not cover a past day
    }
  }
  return fallback;
}

/** Measured delay (s) at each timed stop of one trip, from its sightings. */
export function tripDelays(p: Pattern, timing: number, startSec: number, ymd: string, rows: readonly ObsRow[]) {
  const seen = rows.map((o) => ({ ...o, i: seqToIndex(p, o.q) })).filter((o) => o.i >= 0);
  const out: { index: number; stopId: string; scheduledAt: number; delayS: number }[] = [];
  const lastIndex = p.stopIds.length - 1;
  for (let k = 0; k <= lastIndex; k++) {
    if (p.timepoint[k] !== 1) continue;
    let at: number | undefined;
    let scheduledAt: number;
    if (k < lastIndex) {
      const before = seen.filter((o) => o.i <= k).map((o) => o.last);
      const after = seen.filter((o) => o.i > k).map((o) => o.first);
      if (!before.length || !after.length) continue;
      const b = Math.max(...before);
      const a = Math.min(...after);
      if (a < b) continue;
      at = (a + b) / 2;
      scheduledAt = gtfsTimeToMs(ymd, startSec + depOffset(p, timing, k));
    } else {
      const stops = seen.filter((o) => o.i === k && o.x).map((o) => o.first);
      if (!stops.length) continue;
      at = Math.min(...stops);
      scheduledAt = gtfsTimeToMs(ymd, startSec + arrOffset(p, timing, k));
    }
    const delayS = Math.round((at - scheduledAt) / 1000);
    if (Math.abs(delayS) > MAX_ABS_DELAY_S) continue;
    out.push({ index: k, stopId: p.stopIds[k], scheduledAt, delayS });
  }
  return out;
}

/** Score one service day. */
export function scoreDay(ctx: ScheduleContext, input: DayInput): DayScore {
  const ymd = input.day.replace(/-/g, '');
  const groups = new Map<string, ObsRow[]>();
  for (const o of input.obs) {
    const key = `${o.r}|${o.dir}|${o.s}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(o);
  }

  const daily = new Map<string, DailyRow>();
  const trips: TripRow[] = [];
  const observed = new Map<string, number>();
  for (const [key, rows] of groups) {
    const [r, dirS, sS] = key.split('|');
    const dir = Number(dirS);
    const s = Number(sS);
    const trip = findTrip(ctx, r, dir, s, ymd);
    if (!trip) continue;
    const delays = tripDelays(trip.p, trip.timing, s, ymd, rows);
    if (!delays.length) continue;
    observed.set(r, (observed.get(r) ?? 0) + 1);
    const t: TripRow = { r, dir, s, hs: trip.p.headsign, ...empty() };
    for (const d of delays) {
      add(t, d.delayS);
      const h = Math.floor(localParts(d.scheduledAt).secOfDay / 3600);
      const dk = `${r}|${d.stopId}|${h}`;
      const row = daily.get(dk) ?? { r, st: d.stopId, h, ...empty() };
      add(row, d.delayS);
      daily.set(dk, row);
    }
    trips.push(t);
  }

  const coverage = [...new Set([...input.watched, ...observed.keys()])].sort().map((r): CoverageRow => {
    let scheduled: number | null = null;
    const file = ctx.routes.get(r);
    if (input.scheduleCovers && file) {
      scheduled = 0;
      for (const p of file.patterns) for (const [, , serviceId] of p.trips) if (runsOn(ctx, serviceId, ymd)) scheduled++;
    }
    return { r, scheduled, observed: observed.get(r) ?? 0, canceled: input.canceled.filter((c) => c.r === r).length };
  });

  return { daily: [...daily.values()], trips, coverage };
}
