import { beforeAll, describe, expect, it } from 'vitest';
import type { RtAllResponse } from '@/data/realtimeTypes';
import type { RouteInfo, StopInfo } from '@/data/types';
import type { SavedTrip } from '@/types';
import type { Dataset } from '../../../scripts/gtfs/buildDataset';
import { local, sampleData } from '@/test/sampleData';
import { SNAPSHOT_NOW, sampleRealtime } from '@/test/sampleRealtime';
import { alightOptions, type ScheduleContext } from '@/lib/schedule';
import { projectOnShape, shapeGeom } from '@/lib/geo/project';
import { legSegments, muted } from '@/lib/map';
import { localParts } from '@/lib/time';
import { approachingVehicles, indexRealtime, tripAlerts, tripBoard } from './index';

let ds: Dataset;
let ctx: ScheduleContext;
let rt: RtAllResponse;
let routes: Map<string, RouteInfo>;
let stops: Map<string, StopInfo>;
beforeAll(async () => {
  ({ ds, ctx } = await sampleData());
  rt = sampleRealtime();
  routes = new Map(ds.routes.map((r) => [r.id, r]));
  stops = new Map(ds.stops.map((s) => [s.id, s]));
});

const trip = (routeIds: string[], board: string, alight: string, departure: SavedTrip['departure'] = { kind: 'now' }) => ({
  legs: [{ routeIds, board: { kind: 'stop' as const, stopId: board }, alight: { kind: 'stop' as const, stopId: alight } }],
  departure,
});

// Route 5 at Ashlee Rd (109762): its 9:37 bus is tracked at the snapshot.
const ASHLEE = '109762';
const downstreamOf = (routeId: string, board: string, k = 5) => alightOptions([ctx.routes.get(routeId)!], board)[k].stopId;

describe('trip board: "Now" trips', () => {
  it('leads with the tracked bus, live, and lists the next ones in order', () => {
    const t = trip(['5-NAN'], ASHLEE, downstreamOf('5-NAN', ASHLEE));
    const b = tripBoard(ctx, indexRealtime(rt), t, SNAPSHOT_NOW);
    expect(b.live).toBe(true);
    expect(b.next).toBeDefined();
    expect(b.next!.board.prediction.kind).toBe('live');
    expect(b.next!.vehicle).toBeDefined();
    expect(b.upcoming.length).toBeGreaterThanOrEqual(4);
    const times = b.upcoming.map((o) => o.board.prediction.at);
    expect([...times].sort((x, y) => x - y)).toEqual(times);
    // Arrival at the get-off stop is after boarding.
    expect(b.next!.alight.prediction.at).toBeGreaterThan(b.next!.board.prediction.at);
    expect(approachingVehicles(b).map((v) => v.id)).toContain(b.next!.vehicle!.id);
  });

  it('never picks a cancelled bus as the next one, but keeps it in the list', () => {
    // Route 20's 10:20 trip is cancelled (trip update). Ride it from its first stop.
    const tripId = '4028319:14946855:16710105';
    const p = ctx.routes.get('20-NAN')!.patterns.find((pp) => pp.trips.some((r) => r[3] === tripId))!;
    const t = trip(['20-NAN'], p.stopIds[0], p.stopIds[6]);
    const b = tripBoard(ctx, indexRealtime(rt), t, local('2026-12-16T10:15'));
    const cancelled = b.upcoming.find((o) => o.tripId === tripId);
    expect(cancelled?.board.prediction.kind).toBe('canceled');
    expect(b.next?.tripId).not.toBe(tripId);
    expect(approachingVehicles(b).every((v) => v.tripId !== tripId)).toBe(true);
  });

  it('works with no live data (all scheduled)', () => {
    const b = tripBoard(ctx, undefined, trip(['5-NAN'], ASHLEE, downstreamOf('5-NAN', ASHLEE)), SNAPSHOT_NOW);
    expect(b.upcoming.every((o) => o.board.prediction.kind === 'scheduled')).toBe(true);
    expect(approachingVehicles(b)).toEqual([]);
  });
});

describe('trip board: set-time trips (plan.md §8 #5)', () => {
  it('shows one bus before the set time and the ones after, live when it is today', () => {
    // Wed 09:20; trip set for 09:30 on weekdays → today.
    const t = trip(['5-NAN'], ASHLEE, downstreamOf('5-NAN', ASHLEE), { kind: 'fixed', time: '09:30', days: [1, 2, 3, 4, 5] });
    const b = tripBoard(ctx, indexRealtime(rt), t, SNAPSHOT_NOW);
    expect(b.anchor.isToday).toBe(true);
    expect(b.live).toBe(true);
    expect(b.earlier).toHaveLength(1);
    expect(b.earlier[0].board.at).toBeLessThan(b.anchor.at);
    expect(b.upcoming.every((o) => o.board.at >= b.anchor.at)).toBe(true);
  });

  it('jumps to the next matching day, as a timetable, when today is not one of its days', () => {
    // Weekend-only trip, viewed on a Wednesday → Saturday, scheduled only.
    const t = trip(['5-NAN'], ASHLEE, downstreamOf('5-NAN', ASHLEE), { kind: 'fixed', time: '09:30', days: [0, 6] });
    const b = tripBoard(ctx, indexRealtime(rt), t, SNAPSHOT_NOW);
    expect(b.anchor.isToday).toBe(false);
    expect(localParts(b.anchor.at).weekday).toBe(6);
    expect(b.live).toBe(false);
    expect([...b.earlier, ...b.upcoming].every((o) => o.board.prediction.kind === 'scheduled')).toBe(true);
    expect(b.next).toBeDefined();
  });
});

describe('trip alerts', () => {
  it('include route-at-stop alerts for the trip’s stop, not elsewhere on the route', () => {
    // 30-NAN STOP CLOSURE is at 109983.
    const p = ctx.routes.get('30-NAN')!.patterns.find((pp) => pp.stopIds.includes('109983'))!;
    const i = p.stopIds.indexOf('109983');
    const atClosed = trip(['30-NAN'], '109983', p.stopIds[i + 3]);
    expect(tripAlerts(rt.alerts, atClosed, undefined, SNAPSHOT_NOW).map((a) => a.header)).toContain('STOP CLOSURE');
    const elsewhere = trip(['30-NAN'], p.stopIds[1], p.stopIds[3]);
    expect(tripAlerts(rt.alerts, elsewhere, undefined, SNAPSHOT_NOW).map((a) => a.header)).not.toContain('STOP CLOSURE');
  });
});

describe('ride segments on the map', () => {
  it('draws only the stretch from get-on to get-off, in route colour', () => {
    const alight = downstreamOf('5-NAN', ASHLEE, 8);
    const fc = legSegments([ctx.routes.get('5-NAN')!], trip(['5-NAN'], ASHLEE, alight).legs[0], routes);
    expect(fc.features.length).toBeGreaterThan(0);
    const f = fc.features[0];
    expect(f.properties.color).toBe(`#${routes.get('5-NAN')!.color}`);
    const [startLon, startLat] = f.geometry.coordinates[0];
    const [endLon, endLat] = f.geometry.coordinates[f.geometry.coordinates.length - 1];
    const near = (lat: number, lon: number, s: StopInfo) => Math.abs(lat - s.lat) < 0.002 && Math.abs(lon - s.lon) < 0.003;
    expect(near(startLat, startLon, stops.get(ASHLEE)!)).toBe(true);
    expect(near(endLat, endLon, stops.get(alight)!)).toBe(true);
    // Every point lies on the route's shape.
    const g = shapeGeom(ctx.routes.get('5-NAN')!.shapes[f.properties.shapeId]);
    for (const [lon, lat] of f.geometry.coordinates) expect(projectOnShape(g, [lat, lon])!.offM).toBeLessThan(1);
  });

  it('marks context lines muted', () => {
    const fc = muted(legSegments([ctx.routes.get('5-NAN')!], trip(['5-NAN'], ASHLEE, downstreamOf('5-NAN', ASHLEE)).legs[0], routes));
    expect(fc.features.every((f) => f.properties.muted)).toBe(true);
  });
});

describe('multi-step trips (Phase 12)', () => {
  const MIN = 60_000;
  const leg = (routeIds: string[], board: string, alight: string) => ({
    routeIds,
    board: { kind: 'stop' as const, stopId: board },
    alight: { kind: 'stop' as const, stopId: alight },
  });

  /** A real transfer in the sample feed: ride route A to a stop also served by route B, then ride B on. */
  function findTransfer() {
    for (const [a, fa] of ctx.routes) {
      for (const p of fa.patterns) {
        for (let k = 3; k < p.stopIds.length - 1; k++) {
          const t = p.stopIds[k];
          for (const [b, fb] of ctx.routes) {
            if (b === a) continue;
            const on = alightOptions([fb], t);
            if (on.length > 4) return { a, b, start: p.stopIds[0], transfer: t, end: on[3].stopId };
          }
        }
      }
    }
    throw new Error('no transfer in sample');
  }

  it('chains each first bus to a connecting bus at least 2 min after arrival + walk', () => {
    const x = findTransfer();
    const t = { legs: [leg([x.a], x.start, x.transfer), leg([x.b], x.transfer, x.end)], departure: { kind: 'now' as const } };
    const now = local('2026-12-16T09:00');
    const b = tripBoard(ctx, undefined, t, now);
    expect(b.journeys!.length).toBeGreaterThan(0);
    for (const j of b.journeys!.filter((jj) => jj.complete)) {
      const [first, second] = j.legs;
      expect(second.board.prediction.at).toBeGreaterThanOrEqual(first.alight.prediction.at + 2 * MIN);
      expect(j.transfers[0].walk.minutes).toBe(0);
      expect(j.transfers[0].waitMin).toBeGreaterThanOrEqual(2);
      expect(j.arriveAt).toBe(second.alight.prediction.at);
    }
    // The next journey starts with the next bus or a later one, and no later
    // first bus makes the same connection (you'd only wait longer).
    expect(b.nextJourney!.legs[0].board.prediction.at).toBeGreaterThanOrEqual(b.next!.board.prediction.at);
    const key = (j: typeof b.nextJourney) => j!.legs.slice(1).map((o) => o.tripId).join('|');
    const complete = b.journeys!.filter((j) => j.complete);
    expect(new Set(complete.map(key)).size).toBe(complete.length);
    expect(b.legBoards).toHaveLength(1);
    expect(b.legBoards![0].next).toBe(b.nextJourney?.legs[1]);
  });

  it('allows for walking time: a long walk can push you to a later connection', () => {
    const x = findTransfer();
    const t = { legs: [leg([x.a], x.start, x.transfer), leg([x.b], x.transfer, x.end)], departure: { kind: 'now' as const } };
    const now = local('2026-12-16T09:00');
    const noWalk = tripBoard(ctx, undefined, t, now).nextJourney!;
    const walk = { fromStopId: x.transfer, toStopId: x.transfer, meters: 1000, minutes: 10 };
    const withWalk = tripBoard(ctx, undefined, t, now, { walks: [walk] }).nextJourney!;
    expect(withWalk.transfers[0].readyAt).toBe(withWalk.legs[0].alight.prediction.at + 10 * MIN);
    expect(withWalk.legs[1].board.prediction.at).toBeGreaterThanOrEqual(withWalk.transfers[0].readyAt + 2 * MIN);
    expect(withWalk.legs[1].board.prediction.at).toBeGreaterThanOrEqual(noWalk.legs[1].board.prediction.at);
  });

  it('uses live predictions for the connection', () => {
    const x = findTransfer();
    const t = { legs: [leg([x.a], x.start, x.transfer), leg([x.b], x.transfer, x.end)], departure: { kind: 'now' as const } };
    const b = tripBoard(ctx, indexRealtime(rt), t, SNAPSHOT_NOW);
    for (const j of b.journeys!.filter((jj) => jj.complete)) {
      expect(j.legs[1].board.prediction.at).toBeGreaterThanOrEqual(j.legs[0].alight.prediction.at + 2 * MIN);
    }
    expect(tripAlerts(rt.alerts, t, b, SNAPSHOT_NOW)).toBeInstanceOf(Array);
    // Map and line view: connecting buses are included.
    const ids = approachingVehicles(b).map((v) => v.id);
    for (const o of b.legBoards![0].upcoming) if (o.vehicle && o.board.prediction.kind !== 'passed') expect(ids).toContain(o.vehicle.id);
  });

  it('leaves single-bus trips exactly as before', () => {
    const t = trip(['5-NAN'], ASHLEE, downstreamOf('5-NAN', ASHLEE));
    const b = tripBoard(ctx, indexRealtime(rt), t, SNAPSHOT_NOW);
    expect(b.journeys).toBeUndefined();
    expect(b.legBoards).toBeUndefined();
  });
});
