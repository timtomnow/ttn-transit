import { beforeAll, describe, expect, it } from 'vitest';
import { buildDataset, buildServices, compareRouteShortNames, type Dataset } from './buildDataset';
import { parseCsv, parseGtfsTime } from './csv';
import { readFeed, type FeedFiles } from './readFeed';
import { decodePolyline } from '../../src/lib/geo/polyline';

// ───────── against the real sample feed (sample-files/, 2026-12-16) ─────────

let ds: Dataset;
beforeAll(async () => {
  ds = buildDataset(await readFeed('sample-files/GTFS'), { source: 'sample', builtAt: 0 });
});

describe('sample feed', () => {
  it('has the expected counts', () => {
    expect(ds.meta.counts).toMatchObject({ routes: 22, stops: 842, trips: 3368 });
    expect(ds.meta.timezone).toBe('America/Vancouver');
    expect(ds.meta.feedStart).toBe('20261214');
    expect(ds.meta.feedEnd).toBe('20270102');
  });

  it('strips the UTF-8 BOM from headers', () => {
    expect(ds.routes.every((r) => /-NAN$/.test(r.id))).toBe(true);
    expect(ds.stops[0].id).toMatch(/^\d+$/);
  });

  it('sorts routes naturally', () => {
    expect(ds.routes.map((r) => r.short).slice(0, 10)).toEqual([
      '1', '5', '6', '7', '8', '9', '15', '15A', '20', '20A',
    ]);
    expect(ds.routes.map((r) => r.sort)).toEqual(ds.routes.map((_, i) => i));
  });

  it('keeps times past midnight as > 24h on the same service day', () => {
    const rf = ds.routeFiles;
    const hit = [...rf.values()]
      .flatMap((f) => f.patterns)
      .flatMap((p) => p.trips.map((t) => ({ p, t })))
      .find(({ t }) => t[3] === '4028051:14946076:16709808');
    expect(hit).toBeDefined();
    const { p, t } = hit!;
    const arrival = t[0] + p.timings[t[1]].arr[7]; // stop_sequence 8
    expect(arrival).toBe(parseGtfsTime('24:03:00'));
  });

  it('finds route 5’s "to Westwood" short-turn pattern', () => {
    const headsigns = ds.routeFiles.get('5-NAN')!.patterns.map((p) => p.headsign);
    expect(headsigns).toContain('Fairview - to Westwood');
    expect(headsigns).toContain('Fairview - to Downtown');
  });

  it('produces internally consistent route files', () => {
    const stopIds = new Set(ds.stops.map((s) => s.id));
    let trips = 0;
    for (const [routeId, file] of ds.routeFiles) {
      expect(file.routeId).toBe(routeId);
      expect(ds.meta.routeFiles[routeId]).toMatch(/^[0-9a-f]{10}$/);
      for (const p of file.patterns) {
        expect(p.stopIds.length).toBeGreaterThan(1);
        expect(p.distM).toHaveLength(p.stopIds.length);
        expect(p.timepoint).toHaveLength(p.stopIds.length);
        for (const s of p.stopIds) expect(stopIds.has(s)).toBe(true);
        for (const t of p.timings) {
          expect(t.arr).toHaveLength(p.stopIds.length);
          expect(t.arr[0]).toBe(0);
          if (t.dep) expect(t.dep).toHaveLength(p.stopIds.length);
          // monotonic non-decreasing along the trip
          for (let i = 1; i < t.arr.length; i++) expect(t.arr[i]).toBeGreaterThanOrEqual(t.arr[i - 1]);
        }
        for (const [start, ti, serviceId] of p.trips) {
          expect(p.timings[ti]).toBeDefined();
          expect(ds.services[serviceId]).toBeDefined();
          expect(start).toBeGreaterThanOrEqual(0);
        }
        for (let i = 1; i < p.trips.length; i++) expect(p.trips[i][0]).toBeGreaterThanOrEqual(p.trips[i - 1][0]);
        expect(file.shapes[p.shapeId]).toBeDefined();
        trips += p.trips.length;
      }
    }
    expect(trips).toBe(3368);
  });

  it('omits stopSeq when stop_sequence is 1..n (true for every BC Transit trip today)', () => {
    for (const f of ds.routeFiles.values()) for (const p of f.patterns) expect(p.stopSeq).toBeUndefined();
  });

  it('flags roughly 1 in 6 stop visits as timepoints', () => {
    let tp = 0;
    let all = 0;
    for (const f of ds.routeFiles.values()) {
      for (const p of f.patterns) {
        const visits = p.trips.length;
        tp += p.timepoint.filter((x) => x === 1).length * visits;
        all += p.timepoint.length * visits;
      }
    }
    expect(tp / all).toBeGreaterThan(0.12);
    expect(tp / all).toBeLessThan(0.2);
  });

  it('attaches serving routes to stops', () => {
    const served = ds.stops.filter((s) => s.routes.length > 0);
    expect(served.length).toBeGreaterThan(700);
    const multi = ds.stops.find((s) => s.routes.includes('5-NAN') && s.routes.includes('15-NAN'));
    expect(multi).toBeDefined(); // 5 and 15 overlap (the either/or example)
  });

  it('encodes decodable, simplified shapes', () => {
    const shape = Object.values(ds.routeFiles.get('1-NAN')!.shapes)[0];
    const pts = decodePolyline(shape.poly);
    expect(pts.length).toBeGreaterThan(10);
    for (const [lat, lon] of pts) {
      expect(lat).toBeGreaterThan(48.5);
      expect(lat).toBeLessThan(50);
      expect(lon).toBeGreaterThan(-125.5);
      expect(lon).toBeLessThan(-123);
    }
    expect(shape.lenM).toBeGreaterThan(1000);
  });
});

// ───────── synthetic edge cases ─────────

const tiny = (overrides: Record<string, string> = {}): FeedFiles =>
  new Map(
    Object.entries({
      'agency.txt': 'agency_id,agency_name,agency_url,agency_timezone\n0,Test,https://x,America/Vancouver\n',
      'routes.txt': 'route_id,route_short_name,route_long_name,route_type\nR,1,One,3\n',
      'stops.txt':
        'stop_id,stop_name,stop_lat,stop_lon\nA,"Alpha, North",49.1,-123.9\nB,Beta,49.11,-123.9\nC,Gamma,49.12,-123.9\n',
      'trips.txt': 'route_id,service_id,trip_id,trip_headsign,direction_id\nR,S,T1,Somewhere,0\n',
      'stop_times.txt':
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence,shape_dist_traveled\n' +
        'T1,08:00:00,08:00:00,A,1,0\nT1,,,B,2,300\nT1,08:10:00,08:10:00,C,3,1000\n',
      'calendar.txt':
        'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
        'S,1,1,1,1,1,0,0,20261214,20261220\n',
      'calendar_dates.txt': 'service_id,date,exception_type\nS,20261216,2\nS,20261219,1\n',
      ...overrides,
    }),
  );

describe('synthetic feed', () => {
  it('handles quoted CSV fields', () => {
    expect(parseCsv('a,b\n"x, y",z\n')).toEqual([{ a: 'x, y', b: 'z' }]);
  });

  it('expands calendar.txt and applies calendar_dates exceptions', () => {
    // Mon 14 – Fri 18, minus Wed 16, plus Sat 19
    expect(buildServices(tiny()).S).toEqual(['20261214', '20261215', '20261217', '20261218', '20261219']);
  });

  it('interpolates missing times by distance and defaults timepoints', () => {
    const d = buildDataset(tiny(), { source: 'test' });
    const p = d.routeFiles.get('R')!.patterns[0];
    expect(p.timings[0].arr).toEqual([0, 180, 600]); // 300 m of 1000 m → 30% of 600 s
    expect(p.timepoint).toEqual([1, 0, 1]);
    expect(d.stops.find((s) => s.id === 'A')!.name).toBe('Alpha, North');
  });

  it('keeps real stop_sequence values when they are not 1..n', () => {
    const d = buildDataset(
      tiny({
        'stop_times.txt':
          'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
          'T1,08:00:00,08:00:00,A,10\nT1,08:05:00,08:05:00,B,20\nT1,08:10:00,08:10:00,C,30\n',
      }),
      { source: 'test' },
    );
    expect(d.routeFiles.get('R')!.patterns[0].stopSeq).toEqual([10, 20, 30]);
  });

  it('rejects broken references', () => {
    const bad = tiny({
      'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,Z,1\n',
    });
    expect(() => buildDataset(bad, { source: 'test' })).toThrow(/unknown stop Z/);
    const missing = tiny();
    missing.delete('trips.txt');
    expect(() => buildDataset(missing, { source: 'test' })).toThrow(/missing trips.txt/);
  });

  it('parses GTFS times and route names', () => {
    expect(parseGtfsTime('25:30:05')).toBe(25 * 3600 + 30 * 60 + 5);
    expect(() => parseGtfsTime('8am')).toThrow();
    expect(['20A', '9', '15', '1', '15A', 'X'].sort(compareRouteShortNames)).toEqual([
      '1', '9', '15', '15A', '20A', 'X',
    ]);
  });
});
