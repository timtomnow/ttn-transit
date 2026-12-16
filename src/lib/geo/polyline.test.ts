import { describe, expect, it } from 'vitest';
import { decodePolyline, encodePolyline, haversineM, lengthM, simplify, type LatLon } from './polyline';

describe('polyline encoding', () => {
  it('matches the Google reference example', () => {
    const pts: LatLon[] = [
      [38.5, -120.2],
      [40.7, -120.95],
      [43.252, -126.453],
    ];
    expect(encodePolyline(pts)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual(pts);
  });

  it('round-trips Nanaimo coordinates at 5 dp', () => {
    const pts: LatLon[] = [
      [49.16441, -123.93134],
      [49.23685, -124.05305],
    ];
    expect(decodePolyline(encodePolyline(pts))).toEqual(pts);
  });
});

describe('distance + simplify', () => {
  it('haversine is about 111 km per degree of latitude', () => {
    expect(haversineM([49, -124], [50, -124])).toBeGreaterThan(111_000);
    expect(haversineM([49, -124], [50, -124])).toBeLessThan(111_400);
  });

  it('drops collinear points but keeps corners', () => {
    const line: LatLon[] = [
      [49.0, -124.0],
      [49.0005, -124.0],
      [49.001, -124.0],
      [49.001, -123.999],
    ];
    const s = simplify(line, 5);
    expect(s).toEqual([line[0], line[2], line[3]]);
    expect(lengthM(s)).toBeCloseTo(lengthM(line), 3);
  });
});
