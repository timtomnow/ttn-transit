import { describe, expect, it } from 'vitest';
import { formatDistance, nearbyStops, tripWalks, walkBetween, walkMinutes, MAX_WALK_M } from './transfer';

describe('walking time', () => {
  it('is 1 minute per 100 m, rounded up; the same stop is 0', () => {
    expect(walkMinutes(0)).toBe(0);
    expect(walkMinutes(1)).toBe(1);
    expect(walkMinutes(100)).toBe(1);
    expect(walkMinutes(101)).toBe(2);
    expect(walkMinutes(200)).toBe(2);
    expect(walkMinutes(201)).toBe(3);
    expect(walkMinutes(1000)).toBe(10);
  });

  // ~0.009° latitude ≈ 1 km.
  const stops = [
    { id: 'A', lat: 49.16, lon: -123.94 },
    { id: 'B', lat: 49.1609, lon: -123.94 }, // ~100 m
    { id: 'C', lat: 49.1647, lon: -123.94 }, // ~523 m → 6 min
    { id: 'D', lat: 49.1705, lon: -123.94 }, // ~1.17 km
  ];
  const byId = new Map(stops.map((s) => [s.id, s]));

  it('measures straight-line walks between stops', () => {
    expect(walkBetween('A', 'A', byId)).toMatchObject({ meters: 0, minutes: 0 });
    const ab = walkBetween('A', 'B', byId)!;
    expect(ab.meters).toBeGreaterThan(95);
    expect(ab.meters).toBeLessThan(105);
    expect(walkBetween('A', 'C', byId)!.minutes).toBe(6);
    expect(walkBetween('A', 'X', byId)).toBeNull();
  });

  it('finds stops within 1 km, nearest first, including the stop itself', () => {
    const near = nearbyStops('A', stops);
    expect(near.map((w) => w.toStopId)).toEqual(['A', 'B', 'C']);
    expect(near.every((w) => w.meters <= MAX_WALK_M)).toBe(true);
  });

  it('lists the walk at each change of a trip', () => {
    const leg = (b: string, a: string) => ({ routeIds: ['x'], board: { kind: 'stop' as const, stopId: b }, alight: { kind: 'stop' as const, stopId: a } });
    const walks = tripWalks({ legs: [leg('Z', 'A'), leg('C', 'Y'), leg('Y', 'Q')] }, byId);
    expect(walks.map((w) => [w.fromStopId, w.toStopId, w.minutes])).toEqual([
      ['A', 'C', 6],
      ['Y', 'Y', 0],
    ]);
  });

  it('formats distances', () => {
    expect(formatDistance(250)).toBe('250 m');
    expect(formatDistance(1000)).toBe('1.0 km');
  });
});
