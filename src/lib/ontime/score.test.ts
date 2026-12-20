import { beforeAll, describe, expect, it } from 'vitest';
import type { Pattern } from '@/data/types';
import { sampleData } from '@/test/sampleData';
import type { ScheduleContext } from '@/lib/schedule';
import { depOffset } from '@/lib/schedule/context';
import { gtfsTimeToMs } from '@/lib/time';
import { classify, scoreDay, tripDelays, type ObsRow } from './score';

let ctx: ScheduleContext;
let p: Pattern;
let trip: { startSec: number; timing: number };
const DAY = '2026-12-16';
const YMD = '20261216';

beforeAll(async () => {
  ({ ctx } = await sampleData());
  p = ctx.routes.get('5-NAN')!.patterns.find((x) => x.timepoint.filter((t) => t === 1).length >= 3)!;
  const [startSec, timing] = p.trips[Math.floor(p.trips.length / 2)];
  trip = { startSec, timing };
});

/**
 * Sightings of one trip running `delayS` late at every stop: heading to stop i
 * from just after it left stop i−1 until just before it leaves stop i.
 */
function sightings(delayS: number, { upTo }: { upTo?: number } = {}): ObsRow[] {
  const dep = (i: number) => gtfsTimeToMs(YMD, trip.startSec + depOffset(p, trip.timing, i)) + delayS * 1000;
  const rows: ObsRow[] = [];
  const last = upTo ?? p.stopIds.length - 1;
  for (let i = 1; i <= last; i++) {
    rows.push({
      r: '5-NAN',
      dir: p.directionId,
      s: trip.startSec,
      q: i + 1, // stop_sequence is 1..n in this feed
      st: p.stopIds[i],
      first: dep(i - 1) + 10_000,
      last: Math.max(dep(i - 1) + 10_000, dep(i) - 10_000),
      x: i === p.stopIds.length - 1,
    });
  }
  return rows;
}

describe('on-time window (3 min early to 5 min late)', () => {
  it('classifies delays at the edges', () => {
    expect(classify(-181)).toBe('early');
    expect(classify(-180)).toBe('onTime');
    expect(classify(0)).toBe('onTime');
    expect(classify(300)).toBe('onTime');
    expect(classify(301)).toBe('late');
  });
});

describe('scoring a trip from its sightings', () => {
  it('measures the delay at each timed stop from the gap between sightings', () => {
    const delays = tripDelays(p, trip.timing, trip.startSec, YMD, sightings(240));
    const timed = p.timepoint.filter((t) => t === 1).length;
    expect(delays.length).toBeGreaterThanOrEqual(timed - 2);
    for (const d of delays.filter((x) => x.index < p.stopIds.length - 1)) expect(Math.abs(d.delayS - 240)).toBeLessThanOrEqual(15);
    expect(delays.every((d) => p.timepoint[d.index] === 1)).toBe(true);
  });

  it('skips stops the bus wasn\'t seen around (no data is not "on time")', () => {
    const half = Math.floor(p.stopIds.length / 2);
    const delays = tripDelays(p, trip.timing, trip.startSec, YMD, sightings(0, { upTo: half }));
    expect(delays.every((d) => d.index < half)).toBe(true);
  });

  it('builds daily, per-trip and coverage results', () => {
    const late = scoreDay(ctx, { day: DAY, obs: sightings(420), canceled: [], watched: ['5-NAN'], scheduleCovers: true });
    const t = late.trips[0];
    expect(t).toMatchObject({ r: '5-NAN', s: trip.startSec, hs: p.headsign });
    expect(t.late).toBeGreaterThan(0);
    expect(t.onTime + t.early).toBe(t.n - t.late);
    expect(late.daily.reduce((a, d) => a + d.n, 0)).toBe(t.n);
    expect(late.daily.every((d) => d.h >= 0 && d.h <= 23)).toBe(true);
    const cov = late.coverage.find((c) => c.r === '5-NAN')!;
    expect(cov.observed).toBe(1);
    expect(cov.scheduled).toBeGreaterThan(10);

    const early = scoreDay(ctx, { day: DAY, obs: sightings(-240), canceled: [{ r: '5-NAN', dir: 0, s: 1 }], watched: ['5-NAN', '40-NAN'], scheduleCovers: false });
    expect(early.trips[0].early).toBeGreaterThan(0);
    expect(early.coverage).toEqual([
      { r: '40-NAN', scheduled: null, observed: 0, canceled: 0, unassigned: 0 },
      { r: '5-NAN', scheduled: null, observed: 1, canceled: 1, unassigned: 0 },
    ]);
  });

  it('gives "no bus assigned" its own outcome, only when no bus was ever seen and it wasn’t cancelled', () => {
    const other = p.trips.find(([s]) => s !== trip.startSec)!;
    const third = p.trips.find(([s]) => s !== trip.startSec && s !== other[0])!;
    const seenLate = { r: '5-NAN', dir: p.directionId, s: trip.startSec, first: 1, last: 2 }; // later got a bus
    const never = { r: '5-NAN', dir: p.directionId, s: other[0], first: 1, last: 2 };
    const alsoCanceled = { r: '5-NAN', dir: p.directionId, s: third[0], first: 1, last: 2 };
    const day = scoreDay(ctx, {
      day: DAY,
      obs: sightings(0),
      canceled: [{ r: '5-NAN', dir: p.directionId, s: third[0] }],
      unassigned: [seenLate, never, alsoCanceled],
      watched: ['5-NAN'],
      scheduleCovers: true,
    });
    expect(day.outcomes).toEqual(
      expect.arrayContaining([
        { r: '5-NAN', dir: p.directionId, s: other[0], hs: p.headsign, o: 'unassigned' },
        { r: '5-NAN', dir: p.directionId, s: third[0], hs: p.headsign, o: 'canceled' },
      ]),
    );
    expect(day.outcomes).toHaveLength(2);
    expect(day.coverage[0]).toMatchObject({ r: '5-NAN', observed: 1, canceled: 1, unassigned: 1 });
  });

  it('still scores a day exported before migration 0004 (no unassigned list)', () => {
    const day = scoreDay(ctx, { day: DAY, obs: sightings(0), canceled: [], watched: ['5-NAN'], scheduleCovers: true });
    expect(day.outcomes).toEqual([]);
    expect(day.coverage[0].unassigned).toBe(0);
  });

  it('ignores sightings that match no scheduled trip, or are wildly off', () => {
    const none = scoreDay(ctx, { day: DAY, obs: sightings(0).map((o) => ({ ...o, s: 1 })), canceled: [], watched: [], scheduleCovers: true });
    expect(none.trips).toEqual([]);
    const off = tripDelays(p, trip.timing, trip.startSec, YMD, sightings(2 * 3600));
    expect(off).toEqual([]);
  });
});
