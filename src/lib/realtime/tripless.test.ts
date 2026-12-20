import { describe, expect, it } from 'vitest';
import type { RtVehicle } from '@/data/realtimeTypes';
import { vehicleMarkers } from '@/lib/map/vehicles';
import { busesOnRoutes, describeBusPosition, isTripless, splitTripless, triplessNear } from './explore';

// A bus on route 40, and one reporting no trip and no route (seen live 2026-12-20).
const on40 = { id: 'a', tripId: 't1', routeId: '40-NAN', lat: 49.16, lon: -123.94 } as RtVehicle;
const tripless = { id: 'b', lat: 49.161, lon: -123.941, bearing: 90 } as RtVehicle;
const farTripless = { id: 'c', lat: 49.35, lon: -124.4 } as RtVehicle;

describe('trip-less buses ("*")', () => {
  it('are buses with neither a trip nor a route', () => {
    expect(isTripless(tripless)).toBe(true);
    expect(isTripless(on40)).toBe(false);
    expect(isTripless({ routeId: '40-NAN' })).toBe(false); // a route but no trip: not "*"
    expect(splitTripless([on40, tripless])).toEqual({ onRoutes: [on40], tripless: [tripless] });
  });

  it('are drawn with "*" in grey, where the GPS says', () => {
    const [m40, mStar] = vehicleMarkers(undefined, [on40, tripless], new Map([['40-NAN', { id: '40-NAN', short: '40', long: 'VIU Express', color: '00AEEF', textColor: '000000', sort: 40 }]]));
    expect(m40.label).toBe('40');
    expect(mStar).toMatchObject({ label: '*', tripKnown: false, lat: 49.161, lon: -123.941, color: '#71717A' });
  });

  it('show on the all-buses map even when routes are hidden', () => {
    expect(busesOnRoutes([on40, tripless], new Set(['5-NAN']))).toEqual([tripless]);
    expect(busesOnRoutes([on40, tripless], null)).toEqual([on40, tripless]);
  });

  it('are only listed near a map’s area', () => {
    const box: [[number, number], [number, number]] = [
      [-123.95, 49.15],
      [-123.93, 49.17],
    ];
    expect(triplessNear([on40, tripless, farTripless], box, 500)).toEqual([tripless]);
    expect(triplessNear([tripless], null)).toEqual([]);
  });

  it('say plainly that the route is unknown', () => {
    expect(describeBusPosition(undefined, tripless, () => undefined)).toMatch(/no trip/);
  });
});
