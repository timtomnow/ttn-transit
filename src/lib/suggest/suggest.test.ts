import { describe, expect, it } from 'vitest';
import { haversineM } from '@/lib/geo/polyline';
import { local, sampleData } from '@/test/sampleData';
import { MAX_LEGS, MAX_WALK_M, TRANSFER_BUFFER_MIN, walkMinutes } from '@/lib/trip/transfer';
import { connectingRoutes } from '@/lib/trip/draft';
import { ACCESS_RADIUS_M, buildNetwork, MAX_SUGGESTIONS, suggestTrips, walkOf } from './suggest';
import { legsFromParam, legsKey, legsToParam, locToParam, parseLoc, sameLoc } from './location';

const MIN = 60_000;
const VIU: [number, number] = [49.15792, -123.96629];
const WOODGROVE: [number, number] = [49.23666, -124.05054];
const DOWNTOWN: [number, number] = [49.1655, -123.9365];
const COUNTRY_CLUB: [number, number] = [49.20632, -124.00515];
const CEDAR: [number, number] = [49.1, -123.86];
const LANTZVILLE: [number, number] = [49.25, -124.07];

async function setup() {
  const { ds, ctx } = await sampleData();
  const net = buildNetwork(ctx, ds.stops);
  const stop = new Map(ds.stops.map((s) => [s.id, s]));
  return { ds, ctx, net, stop };
}

describe('trip suggestions (sample feed)', () => {
  it('finds the direct routes first, with real departures after the chosen time', async () => {
    const { ctx, net } = await setup();
    const start = local('2026-12-16T08:00');
    const r = suggestTrips({ ctx, net, from: [VIU], to: [WOODGROVE], start });
    expect(r.suggestions.length).toBeGreaterThan(0);
    const first = r.suggestions[0];
    expect(first.legs).toHaveLength(1);
    expect(first.legs[0].routeIds).toContain('40-NAN');
    expect(first.leave).toBeGreaterThanOrEqual(start);
    expect(first.legs[0].depart).toBeGreaterThanOrEqual(start + walkMinutes(first.legs[0].walkBeforeM) * MIN);
    expect(r.directM).toBeGreaterThan(5000);
  });

  it('merges routes that make the same ride ("20 or 20A")', async () => {
    const { ctx, net } = await setup();
    const r = suggestTrips({ ctx, net, from: [DOWNTOWN], to: [COUNTRY_CLUB], start: local('2026-12-16T08:00') });
    const keys = r.suggestions.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(r.suggestions.some((s) => s.legs[0].routeIds.length > 1)).toBe(true);
  });

  it('puts a preferred route first (route page shortcut)', async () => {
    const { ctx, net } = await setup();
    const r = suggestTrips({ ctx, net, from: [DOWNTOWN], to: [COUNTRY_CLUB], start: local('2026-12-16T08:00'), preferRoute: '40-NAN' });
    expect(r.suggestions[0].preferred).toBe(true);
    expect(r.suggestions[0].legs.some((l) => l.routeIds.includes('40-NAN'))).toBe(true);
  });

  it('says when nothing is near one end', async () => {
    const { ctx, net } = await setup();
    const r = suggestTrips({ ctx, net, from: [VIU], to: [[49.6, -125.5]], start: local('2026-12-16T08:00') });
    expect(r).toMatchObject({ suggestions: [], noStopsNearFrom: false, noStopsNearTo: true });
  });

  it('keeps to the rules on every suggestion, transfers included', async () => {
    const { ds, ctx, net, stop } = await setup();
    const files = [...ctx.routes.values()];
    const pairs: [[number, number], [number, number]][] = [
      [VIU, WOODGROVE],
      [CEDAR, LANTZVILLE],
      [LANTZVILLE, DOWNTOWN],
      [COUNTRY_CLUB, CEDAR],
      [WOODGROVE, VIU],
    ];
    let multi = 0;
    for (const start of [local('2026-12-16T07:30'), local('2026-12-16T13:00'), local('2026-12-19T10:00')]) {
      for (const [a, b] of pairs) {
        const r = suggestTrips({ ctx, net, from: [a], to: [b], start });
        expect(r.suggestions.length).toBeLessThanOrEqual(MAX_SUGGESTIONS);
        for (const s of r.suggestions) {
          expect(s.legs.length).toBeGreaterThanOrEqual(1);
          expect(s.legs.length).toBeLessThanOrEqual(MAX_LEGS);
          if (s.legs.length > 1) multi++;
          const first = stop.get(s.legs[0].board)!;
          const last = stop.get(s.legs[s.legs.length - 1].alight)!;
          expect(haversineM(a, [first.lat, first.lon])).toBeLessThanOrEqual(ACCESS_RADIUS_M + 1);
          expect(haversineM(b, [last.lat, last.lon])).toBeLessThanOrEqual(ACCESS_RADIUS_M + 1);
          expect(walkOf(s)).toBeLessThan(r.directM);
          expect(s.legs[0].depart).toBeGreaterThanOrEqual(start);
          s.legs.forEach((l, i) => {
            expect(l.arrive).toBeGreaterThan(l.depart);
            // Every route offered really goes from board to alight, in that order.
            for (const routeId of l.routeIds) {
              expect(connectingRoutes(files.filter((f) => f.routeId === routeId), l.board, l.alight)).toEqual([routeId]);
            }
            if (i > 0) {
              const prev = s.legs[i - 1];
              const from = stop.get(prev.alight)!;
              const to = stop.get(l.board)!;
              const m = haversineM([from.lat, from.lon], [to.lat, to.lon]);
              expect(m).toBeLessThanOrEqual(MAX_WALK_M + 1);
              expect(l.depart).toBeGreaterThanOrEqual(prev.arrive + (walkMinutes(m) + TRANSFER_BUFFER_MIN) * MIN - 1000);
            }
          });
          const lastLeg = s.legs[s.legs.length - 1];
          expect(s.arrive).toBe(lastLeg.arrive + walkMinutes(s.walkAfterM) * MIN);
        }
      }
    }
    // The sample network needs changes for some of these (Cedar ↔ Lantzville).
    expect(multi).toBeGreaterThan(0);
    expect(ds.stops.length).toBeGreaterThan(0);
  });

  it('is quick enough for a phone', async () => {
    const { ctx, net } = await setup();
    const t = performance.now();
    suggestTrips({ ctx, net, from: [CEDAR], to: [LANTZVILLE], start: local('2026-12-16T08:00') });
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('URL form', () => {
  it('reads and writes the two ends', () => {
    expect(parseLoc('me')).toEqual({ kind: 'me' });
    expect(parseLoc('stop:110071')).toEqual({ kind: 'stop', id: '110071' });
    expect(parseLoc('place:c:downtown')).toEqual({ kind: 'place', id: 'c:downtown' });
    expect(parseLoc('place:s:bowen-rd')).toEqual({ kind: 'place', id: 's:bowen-rd' });
    expect(parseLoc('bogus')).toBeUndefined();
    expect(parseLoc('stop:')).toBeUndefined();
    expect(parseLoc(null)).toBeUndefined();
    expect(locToParam({ kind: 'place', id: 'w1' })).toBe('place:w1');
    expect(sameLoc({ kind: 'me' }, parseLoc('me'))).toBe(true);
  });

  it('reads and writes the chosen buses', () => {
    const legs = [
      { routeIds: ['15-NAN', '15A-NAN'], board: '1', alight: '2' },
      { routeIds: ['40-NAN'], board: '3', alight: '4' },
    ];
    expect(legsFromParam(legsToParam(legs))).toEqual(legs);
    expect(legsKey(legs)).toBe('1>2|3>4');
    expect(legsFromParam('x:1|:2:3|5-NAN:1:2')).toEqual([{ routeIds: ['5-NAN'], board: '1', alight: '2' }]);
  });
});
