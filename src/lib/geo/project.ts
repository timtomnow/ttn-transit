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
