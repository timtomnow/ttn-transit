// Project a point onto a route shape: "how far along the route is this bus?"

import type { ShapeData } from '@/data/types';
import { decodePolyline, haversineM, type LatLon } from './polyline';

export type ShapeGeom = {
  pts: LatLon[];
  /**
   * Cumulative distance at each point, in metres, scaled so the last value
   * equals the feed's full shape length (ShapeData.lenM). That keeps it in the
   * same units as Pattern.distM (shape_dist_traveled) despite simplification.
   */
  cum: number[];
};

const geomCache = new WeakMap<ShapeData, ShapeGeom>();

export function shapeGeom(shape: ShapeData): ShapeGeom {
  let g = geomCache.get(shape);
  if (!g) {
    const pts = decodePolyline(shape.poly);
    const raw = [0];
    for (let i = 1; i < pts.length; i++) raw.push(raw[i - 1] + haversineM(pts[i - 1], pts[i]));
    const total = raw[raw.length - 1] || 1;
    const k = shape.lenM > 0 ? shape.lenM / total : 1;
    g = { pts, cum: raw.map((d) => d * k) };
    geomCache.set(shape, g);
  }
  return g;
}

export type Projection = {
  /** Distance along the shape, metres (Pattern.distM units). */
  distM: number;
  /** Perpendicular distance from the shape, metres (GPS error / detours). */
  offM: number;
  point: LatLon;
};

/**
 * Nearest point on the shape. Routes double back on themselves (loops,
 * out-and-back), so several segments can be about equally near. With a hint
 * (roughly where we expect the bus, e.g. its next stop's distance), pick the
 * candidate within `toleranceM` of the best match that is closest to the hint.
 */
export function projectOnShape(
  geom: ShapeGeom,
  p: LatLon,
  hintDistM?: number,
  toleranceM = 40,
): Projection | null {
  const { pts, cum } = geom;
  if (pts.length < 2) return null;
  // Local equirectangular metres around the point.
  const lat0 = (p[0] * Math.PI) / 180;
  const kx = 111_320 * Math.cos(lat0);
  const ky = 110_574;
  const xy = (q: LatLon) => [(q[1] - p[1]) * kx, (q[0] - p[0]) * ky] as const;

  const cands: Projection[] = [];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = xy(pts[i - 1]);
    const [bx, by] = xy(pts[i]);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    cands.push({
      distM: cum[i - 1] + t * (cum[i] - cum[i - 1]),
      offM: Math.hypot(cx, cy),
      point: [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])],
    });
  }
  const best = Math.min(...cands.map((c) => c.offM));
  const near = cands.filter((c) => c.offM <= best + toleranceM);
  if (hintDistM === undefined) return near.reduce((a, b) => (b.offM < a.offM ? b : a));
  return near.reduce((a, b) =>
    Math.abs(b.distM - hintDistM) < Math.abs(a.distM - hintDistM) ? b : a,
  );
}

/** Initial compass bearing from a to b, degrees clockwise from north (0–360). */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const φ1 = (a[0] * Math.PI) / 180;
  const φ2 = (b[0] * Math.PI) / 180;
  const Δλ = ((b[1] - a[1]) * Math.PI) / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * The point `distM` metres along the shape (clamped to its ends), and the
 * direction of travel there. The inverse of projectOnShape.
 */
export function pointAtDistance(geom: ShapeGeom, distM: number): { point: LatLon; bearing: number } | null {
  const { pts, cum } = geom;
  if (pts.length < 2) return null;
  const d = Math.max(0, Math.min(cum[cum.length - 1], distM));
  // Binary search: last segment start with cum[i] ≤ d.
  let lo = 0;
  let hi = pts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid - 1;
  }
  // Skip zero-length segments so the bearing is defined.
  let i = lo;
  while (i < pts.length - 2 && cum[i + 1] - cum[i] === 0) i++;
  const a = pts[i];
  const b = pts[i + 1];
  const span = cum[i + 1] - cum[i];
  const t = span > 0 ? Math.max(0, Math.min(1, (d - cum[i]) / span)) : 0;
  return {
    point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])],
    bearing: bearingDeg(a, b),
  };
}

/** The part of the shape between two distances along it (metres), as points. */
export function sliceShape(geom: ShapeGeom, fromM: number, toM: number): LatLon[] {
  const a = pointAtDistance(geom, Math.min(fromM, toM));
  const b = pointAtDistance(geom, Math.max(fromM, toM));
  if (!a || !b) return [];
  const lo = Math.min(fromM, toM);
  const hi = Math.max(fromM, toM);
  const mid = geom.pts.filter((_, i) => geom.cum[i] > lo && geom.cum[i] < hi);
  return [a.point, ...mid, b.point];
}
