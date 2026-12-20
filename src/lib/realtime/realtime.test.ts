import { beforeAll, describe, expect, it } from 'vitest';
import type { RtAlert, RtAllResponse, RtTripUpdate } from '@/data/realtimeTypes';
import { sampleData } from '@/test/sampleData';
import { SNAPSHOT_NOW, sampleRealtime } from '@/test/sampleRealtime';
import { departuresAt, type ScheduleContext } from '@/lib/schedule';
import { localParts } from '@/lib/time';
import {
  alertsFor,
  alertTitle,
  findPattern,
  indexRealtime,
  isUpcoming,
  liveStopEvent,
  predictAt,
  realtimeStatus,
  realtimeUrl,
  routeUnassigned,
  UNASSIGNED_LEAD_MS,
  vehicleProgress,
  type TripTiming,
} from './index';

let ctx: ScheduleContext;
let rt: RtAllResponse;
beforeAll(async () => {
  ({ ctx } = await sampleData());
  rt = sampleRealtime();
});

const ROUTE20_TRIP = '4028318:14947558:14954572'; // route 20, 09:00 start, dir 1

describe('merging live predictions onto departures', () => {
  it('uses the feed’s prediction at the exact stop', () => {
    // Trip update: departs stop 109903 (stop_sequence 29) at 1797438030 s, 90 s early.
    const deps = departuresAt(ctx, '109903', { routeIds: ['20-NAN'], from: SNAPSHOT_NOW - 3600_000, limit: 20 });
    const ev = deps.find((d) => d.tripId === ROUTE20_TRIP)!;
    expect(ev.stopIndex).toBe(28);
    const live = liveStopEvent(ctx, indexRealtime(rt), ev, SNAPSHOT_NOW);
    expect(live.prediction).toMatchObject({ kind: 'live', delaySec: -90, at: 1797438030000 });
    expect(localParts(live.prediction.scheduledAt).secOfDay).toBe(9 * 3600 + 22 * 60);
  });

  it('falls back to route + start time when trip ids differ between feeds', () => {
    const renamed: RtAllResponse = {
      ...rt,
      tripUpdates: rt.tripUpdates.map((t) => (t.tripId === ROUTE20_TRIP ? { ...t, tripId: 'regenerated-id' } : t)),
    };
    const deps = departuresAt(ctx, '109903', { routeIds: ['20-NAN'], from: SNAPSHOT_NOW - 3600_000, limit: 20 });
    const ev = deps.find((d) => d.tripId === ROUTE20_TRIP)!;
    expect(liveStopEvent(ctx, indexRealtime(renamed), ev, SNAPSHOT_NOW).prediction.kind).toBe('live');
  });

  it('marks canceled trips from the feed', () => {
    const canceled = rt.tripUpdates.filter((t) => t.canceled);
    expect(canceled.length).toBeGreaterThan(0);
    const t = canceled.find((c) => c.routeId && ctx.routes.has(c.routeId) && c.startSec !== undefined)!;
    // Find that trip's first departure on the schedule and check it's canceled.
    const file = ctx.routes.get(t.routeId!)!;
    const p = file.patterns.find((pp) => pp.trips.some((r) => r[3] === t.tripId))!;
    const deps = departuresAt(ctx, p.stopIds[0], { routeIds: [t.routeId!], from: SNAPSHOT_NOW - 6 * 3600_000, limit: 200 });
    const ev = deps.find((d) => d.tripId === t.tripId);
    if (ev) expect(liveStopEvent(ctx, indexRealtime(rt), ev, SNAPSHOT_NOW).prediction.kind).toBe('canceled');
  });

  it('gives most next departures at a busy stop a live prediction', () => {
    const idx = indexRealtime(rt);
    const deps = departuresAt(ctx, '110517', { from: SNAPSHOT_NOW - 1800_000, limit: 30 }) // Woodgrove Bay A
      .map((e) => liveStopEvent(ctx, idx, e, SNAPSHOT_NOW))
      .filter((e) => isUpcoming(e.prediction, SNAPSHOT_NOW))
      .slice(0, 5);
    expect(deps.length).toBe(5);
    expect(deps.some((d) => d.prediction.kind === 'live')).toBe(true);
    for (const d of deps) expect(d.prediction.at).toBeGreaterThanOrEqual(SNAPSHOT_NOW - 30_000);
  });
});

describe('honest Live labels', () => {
  it('shows not-yet-started, untracked, on-time trips as Scheduled', () => {
    const idx = indexRealtime(rt);
    const later = departuresAt(ctx, '110517', { from: SNAPSHOT_NOW + 50 * 60_000, limit: 10 })
      .map((e) => liveStopEvent(ctx, idx, e, SNAPSHOT_NOW))
      .filter((e) => !e.vehicle && e.startSec * 1000 + (e.at - e.sec * 1000) > SNAPSHOT_NOW);
    expect(later.length).toBeGreaterThan(0);
    for (const e of later) {
      if (e.prediction.kind === 'live') expect(Math.abs(e.prediction.delaySec!)).toBeGreaterThanOrEqual(60);
    }
  });
});

describe('no bus assigned', () => {
  // Tonight's case (2026-12-19, route 5): a trip that has started, no bus in
  // the vehicle feed, and a trip update that only restates the timetable
  // (delay 0 everywhere, passed stops dropped as the clock moves on).
  const deps = () => departuresAt(ctx, '109903', { routeIds: ['20-NAN'], from: SNAPSHOT_NOW - 3600_000, limit: 20 });
  const ev = () => deps().find((d) => d.tripId === ROUTE20_TRIP)!;
  const phantom = (opts: { vehicle?: boolean; delay?: number; stale?: boolean } = {}): RtAllResponse => ({
    ...rt,
    vehicles: opts.vehicle ? rt.vehicles : rt.vehicles.filter((v) => v.tripId !== ROUTE20_TRIP),
    tripUpdates: rt.tripUpdates.map((t) =>
      t.tripId === ROUTE20_TRIP ? { ...t, stops: t.stops.map((s) => ({ stopId: s.stopId, seq: s.seq, delay: opts.delay ?? 0 })) } : t,
    ),
    meta: opts.stale ? { ...rt.meta, vehicles: { ...rt.meta.vehicles, stale: true } } : rt.meta,
  });

  it('labels a started trip with no bus and zero delays "unassigned", never Live', () => {
    expect(rt.vehicles.some((v) => v.tripId === ROUTE20_TRIP)).toBe(true); // the real snapshot tracks it
    const p = liveStopEvent(ctx, indexRealtime(phantom()), ev(), SNAPSHOT_NOW).prediction;
    expect(p.kind).toBe('unassigned');
    expect(p.at).toBe(p.scheduledAt); // timetable time, not a "prediction"
  });

  it('drops the warning as soon as a bus is on the trip', () => {
    expect(liveStopEvent(ctx, indexRealtime(phantom({ vehicle: true })), ev(), SNAPSHOT_NOW).prediction.kind).toBe('live');
  });

  it('drops the warning when a bus signs on late under a newer trip id (feed regenerated)', () => {
    const late = phantom();
    const bus = rt.vehicles.find((v) => v.tripId === ROUTE20_TRIP)!;
    const renamed = { ...late, vehicles: [...late.vehicles, { ...bus, tripId: 'regenerated:999:999' }] };
    const before = liveStopEvent(ctx, indexRealtime(late), ev(), SNAPSHOT_NOW).prediction.kind;
    const after = liveStopEvent(ctx, indexRealtime(renamed), ev(), SNAPSHOT_NOW).prediction.kind;
    expect([before, after]).toEqual(['unassigned', 'live']);
    expect(routeUnassigned(ctx, indexRealtime(renamed), '20-NAN', SNAPSHOT_NOW).map((u) => u.tripId)).not.toContain(ROUTE20_TRIP);
  });

  it('keeps a real predicted deviation Live (the bus is late off its previous trip)', () => {
    const p = liveStopEvent(ctx, indexRealtime(phantom({ delay: 240 })), ev(), SNAPSHOT_NOW).prediction;
    expect(p).toMatchObject({ kind: 'live', delaySec: 240 });
  });

  it('says Scheduled, not "no bus", when the vehicle feed is stale', () => {
    expect(liveStopEvent(ctx, indexRealtime(phantom({ stale: true })), ev(), SNAPSHOT_NOW).prediction.kind).toBe('scheduled');
  });

  it('starts warning a few minutes before the trip starts', () => {
    const e = ev();
    const startMs = e.at - (e.sec - e.startSec) * 1000;
    const idx = indexRealtime({ ...phantom(), meta: { ...rt.meta, vehicles: { fetchedAt: startMs - UNASSIGNED_LEAD_MS - 60_000 } } });
    const early = indexRealtime({ ...phantom(), meta: { ...rt.meta, vehicles: { fetchedAt: startMs - UNASSIGNED_LEAD_MS + 60_000 } } });
    expect(liveStopEvent(ctx, idx, e, startMs - UNASSIGNED_LEAD_MS - 60_000).prediction.kind).toBe('scheduled');
    expect(liveStopEvent(ctx, early, e, startMs - UNASSIGNED_LEAD_MS + 60_000).prediction.kind).toBe('unassigned');
  });

  it('lists the trip on the route, and not once its bus is there', () => {
    const list = routeUnassigned(ctx, indexRealtime(phantom()), '20-NAN', SNAPSHOT_NOW);
    expect(list.map((u) => u.tripId)).toContain(ROUTE20_TRIP);
    const tracked = routeUnassigned(ctx, indexRealtime(phantom({ vehicle: true })), '20-NAN', SNAPSHOT_NOW);
    expect(tracked.map((u) => u.tripId)).not.toContain(ROUTE20_TRIP);
  });
});

describe('prediction rules (synthetic updates)', () => {
  let t: TripTiming;
  beforeAll(() => {
    const p = ctx.routes.get('1-NAN')!.patterns[0];
    t = { pattern: p, timing: p.trips[0][1], startSec: 8 * 3600, dayStartMs: 0 };
  });
  const tu = (stops: RtTripUpdate['stops'], extra: Partial<RtTripUpdate> = {}): RtTripUpdate => ({
    canceled: false,
    stops,
    ...extra,
  });
  const stopAt = (i: number) => t.pattern.stopIds[i];

  it('propagates the nearest earlier delay downstream', () => {
    const u = tu([{ stopId: stopAt(5), seq: 6, delay: 120 }]);
    expect(predictAt(t, 9, 'dep', u)).toMatchObject({ kind: 'live', delaySec: 120 });
    expect(predictAt(t, 3, 'dep', u).kind).toBe('passed'); // before the first update
  });

  it('honours skipped and NO_DATA stops', () => {
    const u = tu([
      { stopId: stopAt(4), seq: 5, delay: 60 },
      { stopId: stopAt(6), seq: 7, skipped: true },
      { stopId: stopAt(8), seq: 9, noData: true },
    ]);
    expect(predictAt(t, 6, 'dep', u).kind).toBe('skipped');
    expect(predictAt(t, 7, 'dep', u)).toMatchObject({ kind: 'live', delaySec: 60 }); // skip doesn't reset delay
    expect(predictAt(t, 10, 'dep', u).kind).toBe('nodata'); // propagation stops at NO_DATA
  });

  it('handles canceled trips, trip-level delay, no update, and vehicle position', () => {
    expect(predictAt(t, 3, 'dep', tu([], { canceled: true })).kind).toBe('canceled');
    expect(predictAt(t, 3, 'dep', tu([], { delay: 300 }))).toMatchObject({ kind: 'live', delaySec: 300 });
    expect(predictAt(t, 3, 'dep', undefined).kind).toBe('scheduled');
    expect(predictAt(t, 3, 'dep', undefined, 5).kind).toBe('passed'); // bus already heading to stop 5
  });
});

describe('vehicle progress along the route', () => {
  it('places the route 40 bus between stops 41 and 42 near the line', () => {
    const v = rt.vehicles.find((x) => x.tripId === '4034209:14949862:15484741')!;
    const p = ctx.routes.get('40-NAN')!.patterns.find((pp) => pp.trips.some((r) => r[3] === v.tripId))!;
    const prog = vehicleProgress(v, p, ctx.routes.get('40-NAN')!.shapes[p.shapeId])!;
    expect(prog.nextIndex).toBe(41); // heading to stop_sequence 42
    expect(prog.prevIndex).toBe(40);
    expect(prog.fraction).toBeGreaterThanOrEqual(0);
    expect(prog.fraction).toBeLessThanOrEqual(1);
    expect(prog.offRouteM).toBeLessThan(60);
  });

  it('projects nearly every matched vehicle onto its route shape', () => {
    let matched = 0;
    let onRoute = 0;
    for (const v of rt.vehicles) {
      if (!v.tripId || !v.routeId) continue;
      const file = ctx.routes.get(v.routeId);
      const p = file?.patterns.find((pp) => pp.trips.some((r) => r[3] === v.tripId));
      if (!file || !p) continue;
      matched++;
      const prog = vehicleProgress(v, p, file.shapes[p.shapeId]);
      if (prog && (prog.atStop || (prog.offRouteM ?? 0) < 100)) onRoute++;
    }
    expect(matched).toBeGreaterThan(30);
    expect(onRoute / matched).toBeGreaterThan(0.9);
  });

  it('trusts STOPPED_AT over GPS', () => {
    const p = ctx.routes.get('1-NAN')!.patterns[0];
    const prog = vehicleProgress(
      { id: 'x', lat: 0, lon: 0, stopId: p.stopIds[3], stopSeq: 4, status: 'STOPPED_AT' },
      p,
      undefined,
    )!;
    expect(prog).toMatchObject({ prevIndex: 3, nextIndex: 3, atStop: true });
    expect(findPattern(ctx, '1-NAN', p.id)).toBe(p);
  });
});

describe('alert relevance', () => {
  const route30Stops = () => new Set(ctx.routes.get('30-NAN')!.patterns.flatMap((p) => p.stopIds));

  it('shows the route 30 stop closure on route 30 only', () => {
    const r30 = alertsFor(rt.alerts, { routeIds: ['30-NAN'], stopIds: [...route30Stops()] }, SNAPSHOT_NOW);
    expect(r30.some((a) => a.header === 'STOP CLOSURE')).toBe(true);
    const r5 = alertsFor(
      rt.alerts,
      { routeIds: ['5-NAN'], stopIds: ctx.routes.get('5-NAN')!.patterns.flatMap((p) => p.stopIds) },
      SNAPSHOT_NOW,
    );
    expect(r5.some((a) => a.header === 'STOP CLOSURE')).toBe(false);
  });

  it('matches route-wide, trip-level and inactive alerts correctly', () => {
    expect(alertsFor(rt.alerts, { routeIds: ['70-NAN'] }, SNAPSHOT_NOW).some((a) => a.header === 'DETOUR')).toBe(true);
    expect(
      alertsFor(rt.alerts, { tripIds: ['4028376:14946683:15484716'] }, SNAPSHOT_NOW).some((a) =>
        a.entities.some((e) => e.tripId === '4028376:14946683:15484716'),
      ),
    ).toBe(true);
    const future: RtAlert = { id: 'f', header: 'Later', description: '', periods: [{ start: SNAPSHOT_NOW + 3600_000 }], entities: [] };
    expect(alertsFor([future], {}, SNAPSHOT_NOW)).toHaveLength(0);
    expect(alertsFor([{ ...future, periods: [] }], {}, SNAPSHOT_NOW)).toHaveLength(1); // system-wide, always
  });

  it('drops alerts with no text at all', () => {
    const blank: RtAlert = { id: 'b', header: '', description: ' ', periods: [], entities: [] };
    expect(alertsFor([blank], {}, SNAPSHOT_NOW)).toHaveLength(0);
  });

  it('titles alerts with empty headers from their description', () => {
    expect(alertTitle({ id: 'x', header: ' ', description: 'Snow routes in effect. Expect delays.', periods: [], entities: [] })).toBe(
      'Snow routes in effect.',
    );
  });
});

describe('status + URLs', () => {
  it('derives live / stale / offline from data age', () => {
    expect(realtimeStatus({ configured: false, hasError: false, now: SNAPSHOT_NOW }).status).toBe('disabled');
    expect(realtimeStatus({ configured: true, hasError: false, now: SNAPSHOT_NOW }).status).toBe('loading');
    expect(realtimeStatus({ configured: true, hasError: true, now: SNAPSHOT_NOW }).status).toBe('offline');
    const at = (sec: number) => realtimeStatus({ configured: true, data: rt, hasError: false, now: SNAPSHOT_NOW + sec * 1000 });
    expect(at(20).status).toBe('live');
    expect(at(200).status).toBe('stale');
    expect(at(20 * 60).status).toBe('offline');
    const stale = { ...rt, meta: { ...rt.meta, vehicles: { ...rt.meta.vehicles, stale: true } } } as RtAllResponse;
    expect(realtimeStatus({ configured: true, data: stale, hasError: false, now: SNAPSHOT_NOW }).status).toBe('stale');
  });

  it('builds stable, sorted /rt/all URLs', () => {
    expect(realtimeUrl('https://w.dev', ['5-NAN', '15-NAN', '5-NAN'])).toBe('https://w.dev/rt/all?routes=15-NAN,5-NAN');
    expect(realtimeUrl('https://w.dev')).toBe('https://w.dev/rt/all');
  });
});

