import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodePoints } from '../../src/data/placeTypes';
import { haversineM } from '../../src/lib/geo/polyline';
import { addNearestStreets, bboxAround, limitToServiceArea, nearAnyStop } from './area';
import { PLACES_FILE, placesJsonText } from './build';
import { mergePlaces, osmJsonText, type OsmPlaces } from './merge';
import { overpassQueries, placesFromOsm, samplePolyline, streetsFromOsm, type OsmElement } from './osm';

describe('places.json is up to date', () => {
  it('matches osm.json + curated.csv (run `npm run places:build` after editing curated.csv)', () => {
    expect(fs.readFileSync(PLACES_FILE, 'utf8') === placesJsonText()).toBe(true);
  });
});

describe('OpenStreetMap import', () => {
  it('asks Overpass for named landmarks and streets inside the box', () => {
    const q = overpassQueries({ south: 49, west: -124.1, north: 49.3, east: -123.8 });
    expect(q.places).toContain('nwr["amenity"~"^(university|');
    expect(q.places).toContain('["name"](49,-124.1,49.3,-123.8)');
    expect(q.streets).toContain('way["highway"~"^(motorway|');
    expect(q.streets).toContain('out geom');
  });

  const els: OsmElement[] = [
    { type: 'way', id: 1, center: { lat: 49.15521, lon: -123.96556 }, tags: { amenity: 'university', name: 'Vancouver Island University', short_name: 'VIU', 'addr:housenumber': '900', 'addr:street': 'Fifth Street' } },
    { type: 'node', id: 2, lat: 49.1553, lon: -123.9655, tags: { amenity: 'university', name: 'Vancouver Island University', alt_name: 'Malaspina;VIU' } },
    { type: 'node', id: 3, lat: 49.2, lon: -124, tags: { amenity: 'fuel', name: 'Gas' } }, // not a category we import
    { type: 'node', id: 4, lat: 49.2, lon: -124, tags: { amenity: 'cafe' } }, // no name
    { type: 'node', id: 5, lat: 49.17, lon: -123.94, tags: { place: 'neighbourhood', name: 'Old City' } },
  ];

  it('keeps named landmarks it has a category for, merging a node + area pair', () => {
    const rows = placesFromOsm(els);
    expect(rows.map((r) => r.i)).toEqual(['n5', 'w1']);
    const viu = rows.find((r) => r.i === 'w1')!;
    expect(viu).toMatchObject({ n: 'Vancouver Island University', c: 'University', ad: '900 Fifth Street', p: [49.15521, -123.96556] });
    expect(viu.a).toEqual(['VIU', 'Malaspina']); // aliases from both copies, once each
    expect(rows.find((r) => r.i === 'n5')!.c).toBe('Neighbourhood');
  });

  it('samples a street every ~150 m, ends included', () => {
    const line: [number, number][] = [
      [49.16, -123.94],
      [49.169, -123.94], // ~1 km north
    ];
    const pts = samplePolyline(line);
    expect(pts[0]).toEqual(line[0]);
    expect(pts[pts.length - 1]).toEqual(line[1]);
    expect(pts.length).toBeGreaterThanOrEqual(7);
    expect(haversineM(pts[0], pts[1])).toBeCloseTo(150, -1);
  });

  it('joins same-named ways, but splits far-apart streets and names their area', () => {
    const way = (id: number, name: string, lat: number): OsmElement => ({
      type: 'way',
      id,
      tags: { highway: 'residential', name },
      geometry: [
        { lat, lon: -123.94 },
        { lat: lat + 0.003, lon: -123.94 },
      ],
    });
    const areas = placesFromOsm([
      { type: 'node', id: 10, lat: 49.16, lon: -123.94, tags: { place: 'suburb', name: 'South End' } },
      { type: 'node', id: 11, lat: 49.3, lon: -123.94, tags: { place: 'village', name: 'Lantzville' } },
    ]);
    const streets = streetsFromOsm(
      [way(1, 'Main Street', 49.16), way(2, 'Main Street', 49.163), way(3, 'Main Street', 49.3), way(4, 'Bowen Road', 49.2)],
      areas,
    );
    expect(streets.map((s) => [s.i, s.ar])).toEqual([
      ['s:bowen-rd', undefined],
      ['s:main-st', 'South End'],
      ['s:main-st-2', 'Lantzville'],
    ]);
  });

  it('keeps only what is near a served stop, and notes the nearest street', () => {
    const stops = [{ lat: 49.16, lon: -123.94 }];
    const b = bboxAround(stops, 1000);
    expect(b.south).toBeLessThan(49.16);
    expect(b.north).toBeGreaterThan(49.16);
    const near = nearAnyStop(stops, 1500);
    expect(near([49.165, -123.94])).toBe(true); // ~550 m
    expect(near([49.2, -123.94])).toBe(false); // ~4.4 km
    const out = limitToServiceArea(
      [
        { i: 'n1', n: 'Near', c: 'Café', p: [49.161, -123.94] },
        { i: 'n2', n: 'Far', c: 'Café', p: [49.25, -123.94] },
      ],
      [
        { i: 's:a', n: 'A Street', p: [[49.1612, -123.9402]] },
        { i: 's:b', n: 'B Street', p: [[49.3, -123.94]] },
      ],
      near,
    );
    expect(out.places.map((p) => p.i)).toEqual(['n1']);
    expect(out.streets.map((s) => s.i)).toEqual(['s:a']);
    addNearestStreets(out.places, out.streets);
    expect(out.places[0].nr).toBe('A Street');
  });
});

describe('curated.csv merge', () => {
  const osm: OsmPlaces = {
    osmDate: '2026-12-20',
    places: [
      { i: 'w1', n: 'Vancouver Island University', c: 'University', a: ['VIU'], p: [49.15521, -123.96556] },
      { i: 'n2', n: 'Tim Hortons', c: 'Fast food', p: [49.1, -123.9], nr: 'Bowen Road' },
      { i: 'n3', n: 'Tim Hortons', c: 'Fast food', p: [49.2, -123.9] },
    ],
    streets: [{ i: 's:bowen-rd', n: 'Bowen Road', p: [[49.17, -123.95], [49.171, -123.951]] }],
  };

  it('adds aliases by name or id, edits, hides and adds places', () => {
    const out = mergePlaces(osm, [
      { name: 'vancouver island university', aliases: 'Malaspina; VIU ; ' },
      { id: 'n2', address: '1 Bowen Rd', category: 'Coffee' },
      { id: 'n3', hide: 'yes' },
      { name: 'Bowen Rd', aliases: 'Bowen' },
      { name: 'Downtown', aliases: 'City centre', category: 'Neighbourhood', lat: '49.1655', lon: '-123.9365' },
      {}, // a blank row is fine
    ]);
    expect(out.places.map((p) => p.i)).toEqual(['w1', 'n2', 'c:downtown']);
    expect(out.places[0].a).toEqual(['VIU', 'Malaspina']);
    expect(out.places[1]).toMatchObject({ c: 'Coffee', ad: '1 Bowen Rd' });
    expect(out.places[1].nr).toBeUndefined(); // an address replaces "near"
    expect(out.places[2]).toEqual({ i: 'c:downtown', n: 'Downtown', c: 'Neighbourhood', a: ['City centre'], p: [49.1655, -123.9365] });
    expect(out.streets[0].a).toEqual(['Bowen']);
    expect(decodePoints(out.streets[0].p)).toEqual(osm.streets[0].p);
    expect(out.attribution).toMatch(/OpenStreetMap/);
    expect(osm.places[0].a).toEqual(['VIU']); // the input isn't changed
  });

  it('refuses rows it can’t place, with the CSV line number', () => {
    expect(() => mergePlaces(osm, [{ name: 'Tim Hortons', aliases: 'Timmies' }])).toThrow(/line 2: .*matches 2 .*n2, n3/);
    expect(() => mergePlaces(osm, [{ name: 'Vancover Island Univ' }])).toThrow(/line 2: nothing is called/);
    expect(() => mergePlaces(osm, [{}, { id: 'w999' }])).toThrow(/line 3: no imported place .*w999/);
    expect(() => mergePlaces(osm, [{ name: 'X', lat: '91', lon: '0' }])).toThrow(/valid coordinate/);
    expect(() => mergePlaces(osm, [{ id: 's:bowen-rd', category: 'Road' }])).toThrow(/is a street/);
  });

  it('writes osm.json one entry per line', () => {
    const text = osmJsonText(osm);
    expect(JSON.parse(text)).toEqual(osm);
    expect(text.split('\n')).toHaveLength(osm.places.length + osm.streets.length + 6);
  });
});
