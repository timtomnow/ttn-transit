import { beforeAll, describe, expect, it } from 'vitest';
import type { RouteFile, RouteInfo, StopInfo } from '@/data/types';
import type { Dataset } from '../../../scripts/gtfs/buildDataset';
import { sampleData } from '@/test/sampleData';
import { sampleRealtime } from '@/test/sampleRealtime';
import type { ScheduleContext } from '@/lib/schedule';
import { locateVehicle } from '@/lib/realtime';
import { bearingDeg, pointAtDistance, projectOnShape, shapeGeom } from '@/lib/geo/project';
import type { LatLon } from '@/lib/geo/polyline';
import {
  boundsKey,
  boundsOf,
  cssColor,
  lerpAngle,
  MAX_TRACK_TWEEN_M,
  routeColors,
  routeLines,
  routeStops,
  stopPins,
  tripPins,
  tweenPose,
  vehicleFeatures,
  vehicleIconId,
  vehicleMarkers,
  type MarkerPose,
} from './index';

let ds: Dataset;
let ctx: ScheduleContext;
let routes: Map<string, RouteInfo>;
let stops: Map<string, StopInfo>;
let r5: RouteFile;
beforeAll(async () => {
  ({ ds, ctx } = await sampleData());
  routes = new Map(ds.routes.map((r) => [r.id, r]));
  stops = new Map(ds.stops.map((s) => [s.id, s]));
  r5 = ds.routeFiles.get('5-NAN')!;
});

// Nanaimo region, generously: every coordinate we draw must land in here.
const inRegion = ([lon, lat]: [number, number]) => lon > -124.6 && lon < -123.6 && lat > 49.0 && lat < 49.5;

describe('route lines', () => {
  it('draws each of route 5’s shapes once, as [lon, lat], in the route colour', () => {
    const fc = routeLines([r5], routes);
    const shapeIds = new Set(r5.patterns.map((p) => p.shapeId));
    expect(fc.features).toHaveLength(shapeIds.size);
    expect(new Set(fc.features.map((f) => f.properties.shapeId))).toEqual(shapeIds);
    for (const f of fc.features) {
      expect(f.properties.color).toBe(`#${routes.get('5-NAN')!.color}`);
      expect(f.geometry.coordinates.length).toBeGreaterThan(10);
      expect(f.geometry.coordinates.every(inRegion)).toBe(true);
    }
  });

  it('dedupes shapes shared by several patterns, across the whole system', () => {
    const fc = routeLines(ds.routeFiles.values(), routes);
    const pairs = new Set([...ds.routeFiles.values()].flatMap((f) => f.patterns.map((p) => `${f.routeId}|${p.shapeId}`)));
    expect(fc.features).toHaveLength(pairs.size);
  });

  it('respects a pattern filter (e.g. one direction)', () => {
    const one = r5.patterns[0];
    const fc = routeLines([r5], routes, (p) => p.id === one.id);
    expect(fc.features.map((f) => f.properties.shapeId)).toEqual([one.shapeId]);
  });
});

describe('route stops', () => {
  it('lists every stop on route 5 once, flagging timepoints', () => {
    const fc = routeStops([r5], stops, routes);
    const ids = new Set(r5.patterns.flatMap((p) => p.stopIds));
    expect(fc.features).toHaveLength(ids.size);
    expect(new Set(fc.features.map((f) => f.properties.stopId))).toEqual(ids);

    const timed = new Set(r5.patterns.flatMap((p) => p.stopIds.filter((_, i) => p.timepoint[i])));
    const flagged = fc.features.filter((f) => f.properties.timepoint).map((f) => f.properties.stopId);
    expect(new Set(flagged)).toEqual(timed);
    expect(timed.size).toBeGreaterThan(3);
    expect(timed.size).toBeLessThan(ids.size);
    expect(fc.features.every((f) => inRegion(f.geometry.coordinates))).toBe(true);
  });

  it('places the board and alight pins on their stops', () => {
    const [a, b] = [r5.patterns[0].stopIds[0], r5.patterns[0].stopIds[5]];
    const fc = stopPins({ board: a, alight: b }, stops);
    expect(fc.features.map((f) => [f.properties.kind, f.properties.stopId])).toEqual([
      ['board', a],
      ['alight', b],
    ]);
    expect(fc.features[0].geometry.coordinates).toEqual([stops.get(a)!.lon, stops.get(a)!.lat]);
    expect(fc.features.map((f) => f.properties.label)).toEqual(['A', 'B']);
    expect(stopPins({ alight: 'no-such-stop' }, stops).features).toEqual([]);
    // The wizard's second bus is C/D; "this stop" on a stop page has no letter.
    expect(stopPins({ board: a, alight: b }, stops, 1).features.map((f) => f.properties.label)).toEqual(['C', 'D']);
    expect(stopPins({ stop: a }, stops).features[0].properties.label).toBe('');
  });

  it('letters every bus of a trip and merges a same-stop change', () => {
    const ids = r5.patterns[0].stopIds;
    const at = (stopId: string) => ({ kind: 'stop' as const, stopId });
    const pinsOf = (legs: Parameters<typeof tripPins>[0]) =>
      tripPins(legs, stops).features.map((f) => [f.properties.label, f.properties.kind, f.properties.stopId]);

    expect(pinsOf([{ board: at(ids[0]), alight: at(ids[5]) }])).toEqual([
      ['A', 'board', ids[0]],
      ['B', 'alight', ids[5]],
    ]);
    // Change at the same stop: one pin.
    expect(pinsOf([{ board: at(ids[0]), alight: at(ids[3]) }, { board: at(ids[3]), alight: at(ids[6]) }])).toEqual([
      ['A', 'board', ids[0]],
      ['B·C', 'stop', ids[3]],
      ['D', 'alight', ids[6]],
    ]);
    // Walk to another stop, then a third bus.
    expect(
      pinsOf([
        { board: at(ids[0]), alight: at(ids[2]) },
        { board: at(ids[3]), alight: at(ids[5]) },
        { board: at(ids[5]), alight: at(ids[7]) },
      ]).map((p) => p[0]),
    ).toEqual(['A', 'B', 'C', 'D·E', 'F']);
  });
});

describe('bounds', () => {
  it('covers route 5’s line and all its stops', () => {
    const lines = routeLines([r5], routes);
    const st = routeStops([r5], stops, routes);
    const [[w, s], [e, n]] = boundsOf(lines, st)!;
    for (const f of st.features) {
      const [lon, lat] = f.geometry.coordinates;
      expect(lon).toBeGreaterThanOrEqual(w);
      expect(lon).toBeLessThanOrEqual(e);
      expect(lat).toBeGreaterThanOrEqual(s);
      expect(lat).toBeLessThanOrEqual(n);
    }
    expect(inRegion([w, s]) && inRegion([e, n])).toBe(true);
  });

  it('is null for nothing, and keys are stable strings', () => {
    expect(boundsOf({ type: 'FeatureCollection', features: [] })).toBeNull();
    expect(boundsKey(null)).toBe('');
    expect(
      boundsKey([
        [-123.94001, 49.1],
        [-123.9, 49.2],
      ]),
    ).toBe('-123.9400,49.1000,-123.9000,49.2000');
  });
});

describe('colours', () => {
  it('falls back to neutral grey and keeps text readable', () => {
    expect(cssColor(undefined)).toBe('#71717A');
    expect(cssColor('zzz')).toBe('#71717A');
    expect(routeColors({ color: 'FFFF00', textColor: 'FFFFFF' })).toEqual({ color: '#FFFF00', textColor: '#18181B' });
  });
});

describe('geometry along a shape', () => {
  it('bearing points the right way', () => {
    expect(bearingDeg([49, -124], [49.01, -124])).toBeCloseTo(0, 5);
    expect(bearingDeg([49, -124], [49, -123.99])).toBeCloseTo(90, 1);
    expect(bearingDeg([49, -124], [48.99, -124])).toBeCloseTo(180, 5);
  });

  it('pointAtDistance is the inverse of projectOnShape', () => {
    const shape = r5.shapes[r5.patterns[0].shapeId];
    const g = shapeGeom(shape);
    expect(pointAtDistance(g, 0)!.point).toEqual(g.pts[0]);
    expect(pointAtDistance(g, shape.lenM + 500)!.point).toEqual(g.pts[g.pts.length - 1]);
    for (const d of [250, 1234, shape.lenM / 2]) {
      const at = pointAtDistance(g, d)!;
      const back = projectOnShape(g, at.point, d)!;
      expect(back.offM).toBeLessThan(0.5);
      expect(Math.abs(back.distM - d)).toBeLessThan(1);
    }
  });
});

describe('vehicle markers (sample snapshot)', () => {
  it('snaps matched buses near their line onto it, pointing along it', () => {
    const rt = sampleRealtime();
    const markers = vehicleMarkers(ctx, rt.vehicles, routes);
    expect(markers).toHaveLength(rt.vehicles.length);

    const bus5 = rt.vehicles.find((v) => v.routeId === '5-NAN')!;
    const m = markers.find((x) => x.id === bus5.id)!;
    expect(m.tripKnown).toBe(true);
    expect(m.track?.key).toMatch(/^5-NAN\|/);
    expect(m.label).toBe('5');
    expect(m.color).toBe(`#${routes.get('5-NAN')!.color}`);
    // Drawn on the line, within the snap distance of its GPS fix.
    const g = shapeGeom(m.track!.shape);
    expect(projectOnShape(g, [m.lat, m.lon])!.offM).toBeLessThan(0.5);
    expect(Math.abs(m.lat - bus5.lat) + Math.abs(m.lon - bus5.lon)).toBeLessThan(0.001);
    expect(m.bearing).toBeGreaterThanOrEqual(0);
  });

  it('every matched bus gets a heading, even though only some send one', () => {
    const rt = sampleRealtime();
    const markers = vehicleMarkers(ctx, rt.vehicles, routes);
    const sentHeading = rt.vehicles.filter((v) => v.bearing !== undefined).length;
    const withHeading = markers.filter((m) => m.bearing !== undefined).length;
    expect(withHeading).toBeGreaterThan(sentHeading);
  });

  it('keeps off-route (detour) buses at their raw GPS position', () => {
    const rt = sampleRealtime();
    const far = rt.vehicles.find((v) => {
      const p = locateVehicle(ctx, v)?.progress;
      return p && !p.atStop && (p.offRouteM ?? 0) > 50;
    })!;
    expect(far).toBeDefined();
    const m = vehicleMarkers(ctx, [far], routes)[0];
    expect(m.track).toBeUndefined();
    expect([m.lat, m.lon]).toEqual([far.lat, far.lon]);
    expect(m.bearing).toBe(far.bearing);
  });

  it('marks unmatched buses "trip unknown" without hiding them', () => {
    const rt = sampleRealtime();
    const v = { ...rt.vehicles[0], tripId: 'nope', startSec: 1, routeId: 'NO-ROUTE' };
    const m = vehicleMarkers(ctx, [v], routes)[0];
    expect(m).toMatchObject({ tripKnown: false, label: '', color: '#71717A', lat: v.lat, lon: v.lon });
    // No schedule loaded yet: still drawn.
    expect(vehicleMarkers(undefined, rt.vehicles, routes)).toHaveLength(rt.vehicles.length);
  });
});

describe('animating between polls', () => {
  it('interpolates angles the short way round', () => {
    expect(lerpAngle(350, 10, 0.5)).toBeCloseTo(0, 6);
    expect(lerpAngle(10, 350, 0.25)).toBeCloseTo(5, 6);
    expect(lerpAngle(90, 270, 0)).toBe(90);
  });

  it('follows the road between two positions on the same line', () => {
    const shape = r5.shapes[r5.patterns[0].shapeId];
    const g = shapeGeom(shape);
    const pose = (d: number): MarkerPose => {
      const at = pointAtDistance(g, d)!;
      return { lat: at.point[0], lon: at.point[1], bearing: at.bearing, track: { key: 'k', shape, distM: d } };
    };
    const from = pose(1000);
    const to = pose(1400);
    const mid = tweenPose(from, to, 0.5);
    expect(mid.track!.distM).toBeCloseTo(1200, 6);
    expect(projectOnShape(g, [mid.lat, mid.lon] as LatLon, 1200)!.offM).toBeLessThan(0.5);
    expect(tweenPose(from, to, 0)).toBe(from);
    expect(tweenPose(from, to, 1)).toBe(to);
  });

  it('uses a straight line for big jumps or different lines', () => {
    const shape = r5.shapes[r5.patterns[0].shapeId];
    const a: MarkerPose = { lat: 49.1, lon: -123.9, bearing: 0, track: { key: 'k', shape, distM: 0 } };
    const b: MarkerPose = { lat: 49.2, lon: -124.0, bearing: 90, track: { key: 'k', shape, distM: MAX_TRACK_TWEEN_M + 1 } };
    const mid = tweenPose(a, b, 0.5);
    expect(mid.lat).toBeCloseTo(49.15, 9);
    expect(mid.lon).toBeCloseTo(-123.95, 9);
    expect(mid.bearing).toBeCloseTo(45, 9);
    expect(tweenPose({ lat: 0, lon: 0 }, { lat: 1, lon: 1, bearing: 30 }, 0.5).bearing).toBe(30);
  });

  it('builds map features at the current poses', () => {
    const rt = sampleRealtime();
    const markers = vehicleMarkers(ctx, rt.vehicles.slice(0, 3), routes);
    const poses = new Map([[markers[0].id, { lat: 1, lon: 2 }]]);
    const fc = vehicleFeatures(markers, poses);
    expect(fc.features[0].geometry.coordinates).toEqual([2, 1]);
    expect(fc.features[0].properties.icon).toBe(vehicleIconId(markers[0].color, false));
    expect(fc.features[1].geometry.coordinates).toEqual([markers[1].lon, markers[1].lat]);
  });
});

describe('bounds around a stop', () => {
  it('is about the requested radius each way', async () => {
    const { boundsAround } = await import('./index');
    const { haversineM } = await import('@/lib/geo/polyline');
    const [[w, s], [e, n]] = boundsAround([-123.94, 49.17], 500);
    expect(haversineM([49.17, w], [49.17, e])).toBeCloseTo(1000, -1);
    expect(haversineM([s, -123.94], [n, -123.94])).toBeCloseTo(1000, -1);
  });

  it('pins "this stop" without a label kind clash', () => {
    const id = r5.patterns[0].stopIds[3];
    expect(stopPins({ stop: id }, stops).features.map((f) => f.properties.kind)).toEqual(['stop']);
  });
});

describe('extendBounds', () => {
  it('grows a box to cover extra points, or starts one', async () => {
    const { extendBounds } = await import('./index');
    expect(
      extendBounds(
        [
          [-124, 49],
          [-123.9, 49.1],
        ],
        [[-124.2, 49.05]],
      ),
    ).toEqual([
      [-124.2, 49],
      [-123.9, 49.1],
    ]);
    expect(extendBounds(null, [[-124, 49]])).toEqual([
      [-124, 49],
      [-124, 49],
    ]);
    expect(extendBounds(null, [])).toBeNull();
  });
});
