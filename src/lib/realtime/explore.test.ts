import { beforeAll, describe, expect, it } from 'vitest';
import type { RtAlertsResponse, RtAllResponse, RtVehiclesResponse } from '@/data/realtimeTypes';
import { RT_SCHEMA_VERSION } from '@/data/realtimeTypes';
import type { Dataset } from '../../../scripts/gtfs/buildDataset';
import { local, sampleData } from '@/test/sampleData';
import { SNAPSHOT_NOW, sampleRealtime } from '@/test/sampleRealtime';
import { departuresAt, routeStopLists, type ScheduleContext } from '@/lib/schedule';
import { searchRoutes, searchStops } from '@/lib/search';
import {
  alertCountsByRoute,
  busesByRoute,
  busesOnRoutes,
  combinePositions,
  describeBusPosition,
  indexRealtime,
  liveStopEvent,
  nextByStop,
  realtimeStatus,
  boardableHeadsigns,
  routeCancellations,
  shortHeadsign,
  stopDay,
} from './index';
import { localParts } from '@/lib/time';

let ds: Dataset;
let ctx: ScheduleContext;
let rt: RtAllResponse;
beforeAll(async () => {
  ({ ds, ctx } = await sampleData());
  rt = sampleRealtime();
});

// Cancelled only by a "Canceled" alert (no canceled trip update): route 20, dir 1.
const ALERT_ONLY_CANCEL = '4028340:16707144:16710105';
// Cancelled by trip update (and alert): route 20, 10:20 start.
const TU_CANCEL = '4028319:14946855:16710105';

describe('cancellations announced only by alert', () => {
  it('are in the index', () => {
    const idx = indexRealtime(rt);
    expect(idx.canceledByAlert.has(ALERT_ONLY_CANCEL)).toBe(true); // now a Map of periods
    expect(rt.tripUpdates.some((t) => t.tripId === ALERT_ONLY_CANCEL && t.canceled)).toBe(false);
  });

  it('mark that trip’s departures as canceled', () => {
    const p = ctx.routes.get('20-NAN')!.patterns.find((pp) => pp.trips.some((r) => r[3] === ALERT_ONLY_CANCEL))!;
    const deps = departuresAt(ctx, p.stopIds[0], { routeIds: ['20-NAN'], from: SNAPSHOT_NOW - 12 * 3600_000, limit: 200 });
    const ev = deps.find((d) => d.tripId === ALERT_ONLY_CANCEL)!;
    expect(ev).toBeDefined();
    expect(liveStopEvent(ctx, indexRealtime(rt), ev, SNAPSHOT_NOW).prediction.kind).toBe('canceled');
  });
});

describe('route summaries', () => {
  it('counts live buses per route', () => {
    const counts = busesByRoute(rt.vehicles);
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    expect(total).toBe(rt.vehicles.filter((v) => v.routeId).length);
    expect(counts.get('5-NAN')).toBe(1);
  });

  it('keeps only the shown routes’ buses, plus trip-less ones ("*")', () => {
    expect(busesOnRoutes(rt.vehicles, null)).toEqual(rt.vehicles);
    const tripless = rt.vehicles.filter((v) => !v.routeId && !v.tripId);
    const only5 = busesOnRoutes(rt.vehicles, new Set(['5-NAN']));
    expect(only5.filter((v) => v.routeId).map((v) => v.routeId)).toEqual(['5-NAN']);
    expect(only5.filter((v) => !v.routeId)).toEqual(tripless);
    expect(busesOnRoutes(rt.vehicles, new Set())).toEqual(tripless);
  });

  it('describes where a bus is in words', () => {
    const name = (id: string) => ds.stops.find((s) => s.id === id)?.name;
    const bus = rt.vehicles.find((v) => v.routeId === '5-NAN')!;
    expect(describeBusPosition(ctx, bus, name)).toMatch(/^(At .+|Between .+ and .+) · to .+$/);
    expect(describeBusPosition(undefined, bus, name)).toBe('Live bus, trip unknown');
    expect(describeBusPosition(ctx, { ...bus, routeId: undefined, tripId: undefined }, name)).toMatch(/no trip/);
  });

  it('counts route alerts: 30-NAN has the Hospital Commons stop closure', () => {
    const ids = ds.routes.map((r) => r.id);
    const counts = alertCountsByRoute(rt.alerts, ids, SNAPSHOT_NOW);
    expect(counts.get('30-NAN')).toBeGreaterThanOrEqual(1);
    expect(counts.get('70-NAN')).toBeGreaterThanOrEqual(1); // detour
    expect(counts.get('9-NAN')).toBeGreaterThanOrEqual(1); // Mary Ellen stop closed
    expect(counts.get('5-NAN')).toBe(0);
  });
});

describe('next bus at each stop along a route', () => {
  it('gives route 5 a next departure at most stops, in time order along the line', () => {
    const list = routeStopLists(ctx.routes.get('5-NAN')!)[0];
    const next = nextByStop(ctx, indexRealtime(rt), {
      routeId: '5-NAN',
      directionId: list.directionId,
      stopIds: list.stops.map((s) => s.stopId),
      now: SNAPSHOT_NOW,
    });
    expect(next.size).toBeGreaterThan(list.stops.length * 0.8);
    for (const ev of next.values()) {
      expect(ev.routeId).toBe('5-NAN');
      expect(ev.prediction.at).toBeGreaterThan(SNAPSHOT_NOW - 60_000);
      expect(ev.prediction.kind).not.toBe('canceled');
    }
  });

  it('works without live data (scheduled only)', () => {
    const list = routeStopLists(ctx.routes.get('5-NAN')!)[0];
    const next = nextByStop(ctx, undefined, {
      routeId: '5-NAN',
      directionId: list.directionId,
      stopIds: list.stops.slice(0, 5).map((s) => s.stopId),
      now: SNAPSHOT_NOW,
    });
    expect([...next.values()].every((e) => e.prediction.kind === 'scheduled')).toBe(true);
  });
});

describe('route cancellations', () => {
  it('lists route 20’s cancelled trips from trip updates and alerts, soonest first', () => {
    const list = routeCancellations(ctx, indexRealtime(rt), '20-NAN', SNAPSHOT_NOW);
    const ids = list.map((c) => c.tripId);
    expect(ids).toContain(TU_CANCEL);
    expect(new Set(ids).size).toBe(ids.length);
    expect(list.every((c) => c.endAt >= SNAPSHOT_NOW && c.routeId === '20-NAN')).toBe(true);
    expect([...list].sort((a, b) => a.startAt - b.startAt)).toEqual(list);
  });

  it('is empty for a route with none, or without live data', () => {
    expect(routeCancellations(ctx, indexRealtime(rt), '5-NAN', SNAPSHOT_NOW)).toEqual([]);
    expect(routeCancellations(ctx, undefined, '20-NAN', SNAPSHOT_NOW)).toEqual([]);
  });

  it('drops trips that have already finished', () => {
    const later = SNAPSHOT_NOW + 20 * 3600_000;
    const ids = routeCancellations(ctx, indexRealtime(rt), '20-NAN', later).map((c) => c.tripId);
    expect(ids).not.toContain(TU_CANCEL); // 10:20 trip, long over by early tomorrow
  });
});

describe('positions-only fetch (route list)', () => {
  const meta = { feedTs: SNAPSHOT_NOW, fetchedAt: SNAPSHOT_NOW };
  const v = (): RtVehiclesResponse => ({ v: RT_SCHEMA_VERSION, ...meta, vehicles: rt.vehicles });
  const a = (): RtAlertsResponse => ({ v: RT_SCHEMA_VERSION, ...meta, alerts: rt.alerts });

  it('looks like /rt/all without trip updates, and still counts as live', () => {
    const all = combinePositions(v(), a());
    expect(all.vehicles).toHaveLength(rt.vehicles.length);
    expect(all.alerts).toHaveLength(rt.alerts.length);
    expect(all.tripUpdates).toEqual([]);
    expect(realtimeStatus({ configured: true, data: all, hasError: false, now: SNAPSHOT_NOW + 5000 }).status).toBe('live');
  });

  it('trims vehicles to the given routes, and survives one feed failing', () => {
    expect(combinePositions(v(), a(), ['5-NAN']).vehicles.every((x) => x.routeId === '5-NAN')).toBe(true);
    const half = combinePositions(v(), new Error('boom'));
    expect(half.alerts).toEqual([]);
    expect(half.meta.alerts).toEqual({ error: 'boom' });
    expect(() => combinePositions(new Error('a'), new Error('b'))).toThrow('a');
  });
});

describe('search', () => {
  it('finds routes by number first, then by name', () => {
    expect(searchRoutes(ds.routes, '15').map((r) => r.short)).toEqual(['15', '15A']);
    expect(searchRoutes(ds.routes, '1')[0].short).toBe('1');
    expect(searchRoutes(ds.routes, '1').map((r) => r.short)).toContain('15A');
    const byName = searchRoutes(ds.routes, 'fairview');
    expect(byName.map((r) => r.id)).toContain('5-NAN');
    expect(searchRoutes(ds.routes, '')).toHaveLength(ds.routes.length);
    expect(searchRoutes(ds.routes, 'zzzz')).toEqual([]);
  });

  it('finds served stops by name words or sign number', () => {
    const wg = searchStops(ds.stops, 'woodgrove bay');
    expect(wg.length).toBeGreaterThan(0);
    expect(wg.every((s) => /woodgrove/i.test(s.name) && /bay/i.test(s.name) && s.routes.length)).toBe(true);
    expect(searchStops(ds.stops, '110517').map((s) => s.id)).toEqual(['110517']);
    expect(searchStops(ds.stops, 'w')).toEqual([]);
  });
});

describe('cancellation alerts mean the day they are active', () => {
  it('does not carry a finished morning trip over to tomorrow', () => {
    // Alert active 6:52 am → 12:51 am for route 20's 7:55 am trip: by 9:20 am
    // it has run, and tomorrow's 7:55 is outside the alert's period.
    const list = routeCancellations(ctx, indexRealtime(rt), '20-NAN', SNAPSHOT_NOW);
    expect(list.map((c) => c.tripId)).not.toContain(ALERT_ONLY_CANCEL);
    // Before it ran, it was listed (for today).
    const early = local('2026-12-16T07:00');
    const before = routeCancellations(ctx, indexRealtime(rt), '20-NAN', early).find((c) => c.tripId === ALERT_ONLY_CANCEL);
    expect(before?.serviceDay).toBe('20261216');
  });
});

describe('the same trip on another day is not matched to today’s live data', () => {
  // Bug seen at stop 109762: trip_ids repeat every day, so today's 9:37 route 5
  // prediction was also attached to tomorrow's and Friday's 9:37 runs
  // ("Live · 1439 min early").
  it('only today’s run of a trip is live', () => {
    const idx = indexRealtime(rt);
    const evs = departuresAt(ctx, '109762', { routeIds: ['5-NAN'], from: SNAPSHOT_NOW - 30 * 60_000, limit: 60 }).map(
      (e) => liveStopEvent(ctx, idx, e, SNAPSHOT_NOW),
    );
    const otherDays = evs.filter((e) => e.serviceDay !== '20261216');
    expect(otherDays.length).toBeGreaterThan(0);
    for (const e of otherDays) {
      expect(e.prediction.kind).toBe('scheduled');
      expect(e.vehicle).toBeUndefined();
    }
    const today937 = evs.find((e) => e.serviceDay === '20261216' && e.vehicle);
    expect(today937?.prediction.kind).toBe('live');
    // Each live prediction lands within minutes of its own scheduled time.
    for (const e of evs.filter((x) => x.prediction.kind === 'live')) {
      expect(Math.abs(e.prediction.at - e.prediction.scheduledAt)).toBeLessThan(60 * 60_000);
    }
  });

  it('an alert cancellation applies to the day the alert is active, not every day', () => {
    const p = ctx.routes.get('20-NAN')!.patterns.find((pp) => pp.trips.some((r) => r[3] === ALERT_ONLY_CANCEL))!;
    const evs = departuresAt(ctx, p.stopIds[0], { routeIds: ['20-NAN'], from: local('2026-12-16T05:00'), limit: 400 })
      .filter((d) => d.tripId === ALERT_ONLY_CANCEL)
      .map((e) => liveStopEvent(ctx, indexRealtime(rt), e, local('2026-12-16T06:00')));
    expect(evs.find((e) => e.serviceDay === '20261216')?.prediction.kind).toBe('canceled');
    expect(evs.find((e) => e.serviceDay === '20261217')?.prediction.kind).toBe('scheduled');
  });
});

describe('stop page: one day at a time', () => {
  it('today is live and upcoming only; tomorrow is the scheduled timetable for that date', () => {
    const idx = indexRealtime(rt);
    const today = stopDay(ctx, idx, '109762', '20261216', SNAPSHOT_NOW);
    expect(today.length).toBeGreaterThan(3);
    expect(today.every((e) => e.prediction.at >= SNAPSHOT_NOW - 30 * 60_000)).toBe(true);
    expect(today.some((e) => e.prediction.kind === 'live')).toBe(true);
    // No duplicates: each trip once.
    expect(new Set(today.map((e) => e.tripId)).size).toBe(today.length);

    const tomorrow = stopDay(ctx, idx, '109762', '20261217', SNAPSHOT_NOW);
    expect(tomorrow.length).toBeGreaterThan(today.length);
    expect(tomorrow.every((e) => e.prediction.kind === 'scheduled')).toBe(true);
    expect(tomorrow.every((e) => localParts(e.at).ymd === '20261217')).toBe(true);
    expect([...tomorrow].sort((a, b) => a.at - b.at)).toEqual(tomorrow);
  });

  it('shortens headsigns and lists what you can board per route', () => {
    expect(shortHeadsign('Fairview - to Downtown', 'Fairview')).toBe('to Downtown');
    expect(shortHeadsign('Downtown', 'Fairview')).toBe('Downtown');
    const hs = boardableHeadsigns(ctx, '109762');
    expect([...hs.keys()]).toContain('5-NAN');
    expect(hs.get('5-NAN')![0]).toBe('Fairview - to Downtown');
  });
});
