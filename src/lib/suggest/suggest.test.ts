import { describe, expect, it } from 'vitest';
import { haversineM } from '@/lib/geo/polyline';
import { local, sampleData } from '@/test/sampleData';
import { MAX_LEGS, MAX_WALK_M, TRANSFER_BUFFER_MIN, walkMinutes } from '@/lib/trip/transfer';
import { connectingRoutes } from '@/lib/trip/draft';
import { ACCESS_RADIUS_M, buildNetwork, MAX_SUGGESTIONS, suggestTrips, timeLegs, walkOf } from './suggest';
import { locToParam, parseLoc, sameLoc } from './location';
import { alightChoices, boardChoices, legFiles, pickedFromParam, pickedToParam, refitLeg } from './edit';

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
    const direct = r.suggestions.filter((x) => x.legs.length === 1).flatMap((x) => x.legs[0].routeIds);
    expect(direct).toEqual(expect.arrayContaining(['40-NAN', '15-NAN']));
    expect(first.leave).toBeGreaterThanOrEqual(start);
    expect(first.legs[0].depart).toBeGreaterThanOrEqual(start + walkMinutes(first.legs[0].walkBeforeM) * MIN);
    expect(r.directM).toBeGreaterThan(5000);
  });

  it('prefers the nearby stops over an earlier bus further away (Carnduff Pl → NDSS, Monday 8:00)', async () => {
    const { ctx, net } = await setup();
    // Carnduff Place (both ends of the street) to Nanaimo District Secondary School.
    const carnduff: [number, number][] = [
      [49.16716, -123.9965],
      [49.16715, -123.99472],
    ];
    const ndss: [number, number] = [49.16124, -123.96258];
    const start = local('2026-12-21T08:00');
    const r = suggestTrips({ ctx, net, from: carnduff, to: [ndss], start });
    const routes = r.suggestions.map((s) => s.legs.map((l) => l.routeIds.join('/')).join('>'));
    expect(routes).toEqual(expect.arrayContaining(['5-NAN', '15A-NAN']));
    expect(routes).not.toContain('40-NAN');
    for (const s of r.suggestions) {
      expect(s.legs[0].walkBeforeM).toBeLessThan(500); // not the stops 600 m+ away
      expect(s.walkAfterM).toBeLessThan(200); // Wakesiah at Foster, by the school
    }
    // Waiting at home doesn't count: route 5 from 50 m away ranks first even though it leaves later.
    expect(r.suggestions[0].legs[0].routeIds).toEqual(['5-NAN']);
    expect(r.suggestions[0].leave).toBeGreaterThan(r.suggestions[1].leave);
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

  it('reads and writes the ticked suggestions (several trips, names with any characters)', () => {
    const list = [
      {
        key: '1>2|3>4',
        legs: [
          { routeIds: ['15-NAN', '15A-NAN'], board: '1', alight: '2' },
          { routeIds: ['40-NAN'], board: '3', alight: '4' },
        ],
      },
      { key: '5>6', legs: [{ routeIds: ['5-NAN'], board: '5', alight: '6' }], name: 'Home ~ school; 5 & 15A' },
    ];
    expect(pickedFromParam(pickedToParam(list))).toEqual(list);
    expect(pickedFromParam('k~x:1~;bad;k2~5-NAN:1:2~')).toEqual([{ key: 'k2', legs: [{ routeIds: ['5-NAN'], board: '1', alight: '2' }] }]);
    expect(pickedFromParam(null)).toEqual([]);
  });
});

describe('changing a suggestion’s stops', () => {
  it('offers only stops the same bus serves in that direction, nearest first', async () => {
    const { ctx, ds } = await sampleData();
    const files = [...ctx.routes.values()];
    const stopById = new Map(ds.stops.map((s) => [s.id, s]));
    const carnduff: [number, number] = [49.16716, -123.9965];
    const ndss: [number, number] = [49.16124, -123.96258];
    const net = buildNetwork(ctx, ds.stops);
    const r = suggestTrips({ ctx, net, from: [carnduff], to: [ndss], start: local('2026-12-21T08:00') });
    const five = r.suggestions.find((s) => s.legs[0].routeIds.includes('5-NAN'))!;
    const leg = five.legs[0];
    const dirFiles = legFiles(files, leg.routeIds, leg.directionId);
    const boards = boardChoices(dirFiles, leg.alight, stopById, [carnduff]);
    const alights = alightChoices(dirFiles, leg.board, stopById, [ndss]);
    expect(boards[0].stopId).toBe(leg.board); // the suggested stop is the nearest
    for (let k = 1; k < boards.length; k++) expect(boards[k].meters).toBeGreaterThanOrEqual(boards[k - 1].meters);
    for (const b of boards) expect(connectingRoutes(dirFiles, b.stopId, leg.alight).length).toBeGreaterThan(0);
    for (const a of alights) expect(connectingRoutes(dirFiles, leg.board, a.stopId).length).toBeGreaterThan(0);
    expect(alights.map((a) => a.stopId)).toContain(leg.alight);
  });

  it('keeps only the routes that still make the ride', async () => {
    const { ctx } = await sampleData();
    const files = [...ctx.routes.values()];
    const leg = { routeIds: ['5-NAN', '40-NAN'], board: '109756', alight: '109877' };
    const fitted = refitLeg(files, leg);
    expect(fitted.routeIds.every((r) => connectingRoutes(files, leg.board, leg.alight).includes(r))).toBe(true);
  });
});

describe('editing a saved trip (timeLegs)', () => {
  it('times the trip as it is exactly like the matching suggestion', async () => {
    const { ctx, ds } = await sampleData();
    const net = buildNetwork(ctx, ds.stops);
    const from: [number, number][] = [[49.16716, -123.9965]];
    const to: [number, number][] = [[49.16124, -123.96258]];
    const start = local('2026-12-21T08:00');
    const r = suggestTrips({ ctx, net, from, to, start });
    const s = r.suggestions[0];
    const legs = s.legs.map((l) => ({ routeIds: l.routeIds, board: l.board, alight: l.alight }));
    const t = timeLegs({ ctx, net, legs, from, to, start })!;
    expect(t.key).toBe(s.key);
    expect(t.legs.map((l) => [l.depart, l.arrive])).toEqual(s.legs.map((l) => [l.depart, l.arrive]));
    expect([t.leave, t.arrive, t.walkAfterM]).toEqual([s.leave, s.arrive, s.walkAfterM]);
  });

  it('says null when a bus of the trip has no run soon', async () => {
    const { ctx, ds } = await sampleData();
    const net = buildNetwork(ctx, ds.stops);
    const legs = [{ routeIds: ['5-NAN'], board: '109769', alight: '109756' }]; // wrong way round for route 5's direction here
    const t = timeLegs({ ctx, net, legs, from: [[49.16, -123.96]], to: [[49.167, -123.996]], start: local('2026-12-21T08:00') });
    // Either a real run (if a pattern goes that way) or null: never a run that departs before alight order allows.
    if (t) expect(t.legs[0].arrive).toBeGreaterThan(t.legs[0].depart);
    expect(timeLegs({ ctx, net, legs: [{ routeIds: ['nope'], board: '1', alight: '2' }], from: [[49.16, -123.96]], to: [[49.16, -123.96]], start: local('2026-12-21T08:00') })).toBeNull();
  });
});
