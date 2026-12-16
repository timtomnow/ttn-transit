import { beforeAll, describe, expect, it } from 'vitest';
import type { Dataset } from '../../../scripts/gtfs/buildDataset';
import { local, sampleData } from '@/test/sampleData';
import type { TripLeg } from '@/types';
import {
  alightOptions,
  departureAnchor,
  departuresAt,
  feedWindowStatus,
  legSpanOnPattern,
  routeStopLists,
  stopsServedBy,
  tripOptions,
  tripOptionsAround,
  type ScheduleContext,
} from './index';
import { localParts } from '@/lib/time';

let ds: Dataset;
let ctx: ScheduleContext;
beforeAll(async () => {
  ({ ds, ctx } = await sampleData());
});

const stopName = (id: string) => ds.stops.find((s) => s.id === id)!.name;
const WED_8AM = local('2026-12-16T08:00:00'); // Wednesday, regular weekday service

describe('departuresAt', () => {
  it('returns upcoming departures in time order, all at or after `from`', () => {
    const deps = departuresAt(ctx, '110517', { from: WED_8AM, limit: 8 }); // Woodgrove Bay A
    expect(deps).toHaveLength(8);
    for (let i = 1; i < deps.length; i++) expect(deps[i].at).toBeGreaterThanOrEqual(deps[i - 1].at);
    expect(deps[0].at).toBeGreaterThanOrEqual(WED_8AM);
    expect(deps[0].at - WED_8AM).toBeLessThan(60 * 60_000); // something within the hour
    for (const d of deps) expect(d.isTerminus).toBe(false);
  });

  it('filters by route and serves a stop in both directions', () => {
    // Route 20 serves Departure Bay Rd at Little John Way in both directions.
    const deps = departuresAt(ctx, '109888', { routeIds: ['20-NAN'], from: WED_8AM, limit: 30 });
    expect(deps.length).toBeGreaterThan(0);
    expect(new Set(deps.map((d) => d.routeId))).toEqual(new Set(['20-NAN']));
    expect(new Set(deps.map((d) => d.directionId))).toEqual(new Set([0, 1]));
    const dir1 = departuresAt(ctx, '109888', {
      routeIds: ['20-NAN'],
      directionId: 1,
      from: WED_8AM,
      limit: 5,
    });
    expect(dir1.every((d) => d.directionId === 1)).toBe(true);
  });

  it('includes past-midnight trips from the previous service day', () => {
    // Trip 4028051:… (route 1) starts 23:50 on service 4614 (Mon–Fri Dec 14–18)
    // and reaches its 8th stop at 24:03. Ask at 00:00 Thursday.
    const thursMidnight = local('2026-12-17T00:00:00');
    const deps = departuresAt(ctx, '110207', { routeIds: ['1-NAN'], from: thursMidnight, limit: 3 });
    const late = deps.find((d) => d.tripId === '4028051:14946076:16709808');
    expect(late).toBeDefined();
    expect(late!.serviceDay).toBe('20261216'); // belongs to Wednesday's service
    expect(late!.sec).toBe(24 * 3600 + 180);
    expect(localParts(late!.at)).toMatchObject({ ymd: '20261217', secOfDay: 180 }); // 00:03 Thu
  });

  it('skips days a service does not run (weekend vs weekday)', () => {
    const sat = departuresAt(ctx, '110517', { from: local('2026-12-19T08:00:00'), limit: 40 });
    const wed = departuresAt(ctx, '110517', { from: WED_8AM, limit: 40 });
    const until = (list: typeof sat, from: number) => list.filter((d) => d.at < from + 4 * 3600_000).length;
    // A Saturday morning has less service than a Wednesday morning.
    expect(until(sat, local('2026-12-19T08:00:00'))).toBeLessThan(until(wed, WED_8AM));
  });
});

describe('either/or trip options (5 or 15)', () => {
  // Pick a board/alight pair that BOTH 5 and 15 connect, from the data itself.
  let leg: TripLeg;
  beforeAll(() => {
    const files = [ds.routeFiles.get('5-NAN')!, ds.routeFiles.get('15-NAN')!];
    const served = stopsServedBy(files);
    const both = [...served].filter(([, r]) => r.length === 2).map(([s]) => s);
    for (const board of both) {
      const alight = alightOptions(files, board).find((o) => o.routeIds.length === 2);
      if (alight) {
        leg = {
          routeIds: ['5-NAN', '15-NAN'],
          board: { kind: 'stop', stopId: board },
          alight: { kind: 'stop', stopId: alight.stopId },
        };
        return;
      }
    }
    throw new Error('no shared 5/15 segment found');
  });

  it('merges both routes into one time-ordered list', () => {
    const opts = tripOptions(ctx, leg, { from: WED_8AM, limit: 12 });
    expect(opts.length).toBe(12);
    expect(new Set(opts.map((o) => o.routeId))).toEqual(new Set(['5-NAN', '15-NAN']));
    for (let i = 1; i < opts.length; i++) expect(opts[i].at).toBeGreaterThanOrEqual(opts[i - 1].at);
    for (const o of opts) {
      expect(o.board.stopId).toBe((leg.board as { stopId: string }).stopId);
      expect(o.alight.index).toBeGreaterThan(o.board.index);
      // Times are whole minutes, so adjacent stops can share a minute (0 s ride).
      expect(o.alight.at).toBeGreaterThanOrEqual(o.board.at);
      expect(o.rideSec).toBeGreaterThanOrEqual(0);
    }
    // sanity: names resolve (helps when reading failures)
    expect(stopName(opts[0].board.stopId)).toBeTruthy();
  });

  it('finds nothing in the reverse direction on the same patterns', () => {
    const reverse: TripLeg = { ...leg, board: leg.alight, alight: leg.board };
    const fwd = tripOptions(ctx, leg, { from: WED_8AM, limit: 3 });
    const rev = tripOptions(ctx, reverse, { from: WED_8AM, limit: 3 });
    // Either no service the other way, or it runs on different patterns.
    const fwdPatterns = new Set(fwd.map((o) => o.patternId));
    expect(rev.every((o) => !fwdPatterns.has(o.patternId))).toBe(true);
  });

  it('returns one earlier and three upcoming around an anchor', () => {
    const { before, after } = tripOptionsAround(ctx, leg, WED_8AM);
    expect(before).toHaveLength(1);
    expect(before[0].at).toBeLessThan(WED_8AM);
    expect(after).toHaveLength(3);
    expect(after[0].at).toBeGreaterThanOrEqual(WED_8AM);
  });
});

describe('loops and "between" stops', () => {
  it('boards at the start of a loop and alights at its end (same stop id)', () => {
    // Route 5 main pattern starts and ends at Downtown Exchange Bay D (104180).
    const main = ds.routeFiles.get('5-NAN')!.patterns[0];
    expect(main.stopIds[0]).toBe(main.stopIds[main.stopIds.length - 1]);
    const mid = main.stopIds[Math.floor(main.stopIds.length / 2)];
    const span = legSpanOnPattern(main, {
      board: { kind: 'stop', stopId: mid },
      alight: { kind: 'stop', stopId: main.stopIds[0] },
    });
    expect(span?.alight.first).toBe(main.stopIds.length - 1); // the loop's end, not its start
  });

  it('gives a boarding window between two timed stops', () => {
    const p = ds.routeFiles.get('1-NAN')!.patterns[0];
    const tps = p.timepoint.flatMap((t, i) => (t ? [i] : []));
    // two consecutive timepoints with at least one estimated stop between
    const k = tps.findIndex((t, n) => n + 1 < tps.length && tps[n + 1] - t > 1);
    const [x, y] = [tps[k], tps[k + 1]];
    const leg: TripLeg = {
      routeIds: ['1-NAN'],
      board: { kind: 'between', fromStopId: p.stopIds[x], toStopId: p.stopIds[y] },
      alight: { kind: 'stop', stopId: p.stopIds[p.stopIds.length - 1] },
    };
    const [o] = tripOptions(ctx, leg, { from: WED_8AM, limit: 1 });
    expect(o.board.index).toBe(x);
    expect(o.board.windowEndAt).toBeGreaterThan(o.board.at);
    expect(o.at).toBe(o.board.windowEndAt); // catchable until the bus leaves the span
  });
});

describe('stop lists for the wizard', () => {
  it('merges route 5 short-turn stops into the direction list', () => {
    const [list] = routeStopLists(ds.routeFiles.get('5-NAN')!);
    expect(list.directionId).toBe(1);
    expect(list.headsigns).toEqual(expect.arrayContaining(['Fairview - to Downtown', 'Fairview - to Westwood']));
    const allPatternStops = new Set(ds.routeFiles.get('5-NAN')!.patterns.flatMap((p) => p.stopIds));
    expect(new Set(list.stops.map((s) => s.stopId))).toEqual(allPatternStops);
    expect(list.stops.some((s) => s.timepoint)).toBe(true);
  });

  it('lists alight options nearest first, badged by route', () => {
    const files = [ds.routeFiles.get('5-NAN')!, ds.routeFiles.get('15-NAN')!];
    const board = ds.routeFiles.get('15-NAN')!.patterns[0].stopIds[0];
    const opts = alightOptions(files, board);
    expect(opts.length).toBeGreaterThan(5);
    for (let i = 1; i < opts.length; i++) expect(opts[i].minRideSec).toBeGreaterThanOrEqual(opts[i - 1].minRideSec);
    expect(opts.every((o) => o.routeIds.length >= 1)).toBe(true);
  });
});

describe('feed window + departure anchor', () => {
  it('warns as the feed runs out', () => {
    const meta = { feedStart: '20261214', feedEnd: '20270102', timezone: 'America/Vancouver' };
    expect(feedWindowStatus(meta, WED_8AM)).toEqual({ status: 'ok', daysLeft: 17 });
    expect(feedWindowStatus(meta, local('2026-12-31T12:00:00')).status).toBe('expiring');
    expect(feedWindowStatus(meta, local('2027-01-03T12:00:00')).status).toBe('expired');
    expect(feedWindowStatus(meta, local('2026-12-01T12:00:00')).status).toBe('not-started');
  });

  it('anchors fixed-time trips on the next matching weekday', () => {
    const weekdays815 = { kind: 'fixed' as const, time: '08:15', days: [1, 2, 3, 4, 5] };
    // Wed 08:00 → today 08:15
    expect(departureAnchor(weekdays815, WED_8AM)).toMatchObject({ ymd: '20261216', isToday: true });
    // Wed 08:40 → still today (within the 30-min grace)
    expect(departureAnchor(weekdays815, local('2026-12-16T08:40:00')).isToday).toBe(true);
    // Wed 09:00 → tomorrow
    expect(departureAnchor(weekdays815, local('2026-12-16T09:00:00')).ymd).toBe('20261217');
    // Sat → Monday
    const sat = departureAnchor(weekdays815, local('2026-12-19T07:00:00'));
    expect(sat.ymd).toBe('20261221');
    expect(sat.at).toBe(local('2026-12-21T08:15:00'));
    expect(departureAnchor({ kind: 'now' }, WED_8AM).at).toBe(WED_8AM);
  });
});
