import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodePoints, encodePoints, unpackPlaces, type Place, type PlacesFile } from '@/data/placeTypes';
import { sampleData } from '@/test/sampleData';
import { normKey, tokens } from './normalize';
import { makePlaceIndex, searchPlaces } from './search';
import { distanceFrom, FALLBACK_COUNT, nearestByDirection, NEAR_RADIUS_M, routesAt, stopsNear } from './nearby';

describe('normalising', () => {
  it('ignores case, accents, punctuation and long street words', () => {
    expect(normKey('Bowen Road')).toBe(normKey('BOWEN RD.'));
    expect(normKey("Tim Horton's")).toBe('tim hortons');
    expect(normKey('Café Été')).toBe('cafe ete');
    expect(tokens('Island Highway North')).toEqual(['island', 'hwy', 'n']);
    expect(normKey('Fifth Street')).toBe(normKey('5th St'));
  });
});

const place = (id: string, name: string, category: string, extra: Partial<Place> = {}): Place => ({
  id,
  kind: 'place',
  name,
  category,
  aliases: [],
  points: [[49.15, -123.96]],
  ...extra,
});

describe('place search', () => {
  const places: Place[] = [
    place('w1', 'Vancouver Island University', 'University', { aliases: ['VIU', 'Malaspina'], detail: '900 Fifth Street' }),
    place('w2', 'VIU Transit Exchange', 'Bus station'),
    place('r3', 'Nanaimo Regional General Hospital', 'Hospital', { aliases: ['NRGH'] }),
    place('w4', 'Bowen Park', 'Park'),
    { id: 's:bowen-rd', kind: 'street', name: 'Bowen Road', category: 'Street', aliases: [], points: [[49.17, -123.95]] },
    { id: 's:main-rd', kind: 'street', name: 'Main Road', category: 'Street', aliases: [], detail: 'Cedar', points: [[49.1, -123.86]] },
  ];
  const index = makePlaceIndex(places);
  const ids = (q: string) => searchPlaces(index, q).map((h) => h.place.id);

  it('finds a place by an acronym or old name, saying which name matched', () => {
    expect(searchPlaces(index, 'viu')[0]).toEqual({ place: places[0], matched: 'VIU' });
    expect(ids('malaspina')).toEqual(['w1']);
    expect(ids('nrgh')).toEqual(['r3']);
  });

  it('ranks exact, then starts-with, then word starts', () => {
    expect(ids('viu')).toEqual(['w1', 'w2']); // exact alias before "VIU Transit…"
    expect(ids('island univ')).toEqual(['w1']);
    expect(ids('bowen')).toEqual(['w4', 's:bowen-rd']); // shorter name first on a tie
  });

  it('matches streets written either way, and an address on a street', () => {
    expect(ids('bowen road')[0]).toBe('s:bowen-rd');
    expect(ids('bowen rd')[0]).toBe('s:bowen-rd');
    expect(ids('123 Bowen Rd')).toEqual(['s:bowen-rd']);
    expect(ids('900 fifth st')).toEqual(['w1']); // the university's address
    expect(ids('main rd cedar')).toEqual(['s:main-rd']);
  });

  it('falls back to the category, and needs 2 characters', () => {
    expect(ids('hospital')).toEqual(['r3']);
    expect(ids('v')).toEqual([]);
    expect(ids('  ')).toEqual([]);
    expect(ids('zzz')).toEqual([]);
  });
});

describe('the bundled place list', () => {
  const file = JSON.parse(fs.readFileSync('places/places.json', 'utf8')) as PlacesFile;
  const places = unpackPlaces(file);
  const index = makePlaceIndex(places);

  it('unpacks, with streets as point lists', () => {
    expect(places.length).toBe(file.places.length + file.streets.length);
    const street = places.find((p) => p.kind === 'street')!;
    expect(street.points.length).toBeGreaterThan(0);
    for (const [lat, lon] of street.points) {
      expect(lat).toBeGreaterThan(48);
      expect(lat).toBeLessThan(50);
      expect(lon).toBeGreaterThan(-125);
      expect(lon).toBeLessThan(-123);
    }
  });

  it('finds the places people ask for by their everyday names', () => {
    expect(searchPlaces(index, 'VIU')[0].place.name).toBe('Vancouver Island University');
    expect(searchPlaces(index, 'NRGH')[0].place.name).toBe('Nanaimo Regional General Hospital');
    expect(searchPlaces(index, 'woodgrove mall')[0].place.name).toBe('Woodgrove Centre');
    expect(searchPlaces(index, 'BC Ferries')[0].place.name).toBe('Departure Bay Ferry Terminal');
    expect(searchPlaces(index, 'bowen rd')[0].place.name).toBe('Bowen Road');
  });

  it('rejects a list in another format', () => {
    expect(() => unpackPlaces({ ...file, v: 99 })).toThrow(/format/);
  });
});

describe('street point encoding', () => {
  it('round-trips at 1e-5 degrees', () => {
    const pts: [number, number][] = [
      [49.16388, -123.93812],
      [49.16401, -123.93711],
      [49.2, -124.1],
    ];
    expect(decodePoints(encodePoints(pts))).toEqual(pts);
  });
});

describe('stops near a point', () => {
  // ~0.009° latitude ≈ 1 km.
  const stops = [
    { id: 'A', lat: 49.16, lon: -123.94 },
    { id: 'B', lat: 49.1609, lon: -123.94 }, // ~100 m
    { id: 'C', lat: 49.1647, lon: -123.94 }, // ~523 m
    { id: 'D', lat: 49.1705, lon: -123.94 }, // ~1.17 km
  ];

  it('lists stops within 1 km, closest first', () => {
    const r = stopsNear([[49.16, -123.94]], stops);
    expect(r.within).toBe(true);
    expect(r.stops.map((s) => s.stopId)).toEqual(['A', 'B', 'C']);
    expect(r.stops[0].meters).toBe(0);
    expect(NEAR_RADIUS_M).toBe(1000);
  });

  it('measures from the nearest point of a street', () => {
    expect(distanceFrom([[49.2, -123.94], [49.1705, -123.94]], 49.1705, -123.94)).toBe(0);
    const r = stopsNear([[49.18, -123.94], [49.1705, -123.94]], stops);
    expect(r.stops[0].stopId).toBe('D');
  });

  it('falls back to the closest few when nothing is within 1 km', () => {
    const r = stopsNear([[49.3, -123.94]], stops);
    expect(r.within).toBe(false);
    expect(r.stops).toHaveLength(FALLBACK_COUNT);
    expect(r.stops[0].stopId).toBe('D');
  });
});

describe('nearest stop per route and direction (sample feed)', () => {
  it('keeps one stop per route + direction: at most 2 for a two-way route', async () => {
    const { ds } = await sampleData();
    const stopById = new Map(ds.stops.map((s) => [s.id, s]));
    // Downtown Nanaimo: plenty of routes and stops.
    const near = stopsNear([[49.1655, -123.9365]], ds.stops.filter((s) => s.routes.length)).stops;
    const routeIds = routesAt(near, stopById);
    expect(routeIds.length).toBeGreaterThan(3);
    const files = routeIds.map((r) => ds.routeFiles.get(r)!);
    const list = nearestByDirection(files, near);

    expect(list.length).toBeGreaterThan(0);
    // Closest first, every stop once, each within the radius.
    for (let k = 1; k < list.length; k++) expect(list[k].meters).toBeGreaterThanOrEqual(list[k - 1].meters);
    expect(new Set(list.map((s) => s.stopId)).size).toBe(list.length);
    // No route + direction twice; no route more than twice.
    const catches = list.flatMap((s) => s.catches.map((c) => `${c.routeId}:${c.directionId}`));
    expect(new Set(catches).size).toBe(catches.length);
    const perRoute = new Map<string, number>();
    for (const s of list) for (const c of s.catches) perRoute.set(c.routeId, (perRoute.get(c.routeId) ?? 0) + 1);
    for (const n of perRoute.values()) expect(n).toBeLessThanOrEqual(2);
    // Each chosen stop is the closest boardable one for its route + direction.
    for (const s of list) {
      for (const c of s.catches) {
        const f = ds.routeFiles.get(c.routeId)!;
        const boardable = new Set(
          f.patterns.filter((p) => p.directionId === c.directionId).flatMap((p) => p.stopIds.slice(0, -1)),
        );
        const closest = near.find((n) => boardable.has(n.stopId))!;
        expect(closest.meters).toBe(s.meters);
      }
    }
  });
});
