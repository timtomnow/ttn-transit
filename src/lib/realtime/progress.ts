// Where is a bus along its pattern? Used by both the map and the linear view.

import type { Pattern, ShapeData } from '@/data/types';
import type { RtVehicle } from '@/data/realtimeTypes';
import { projectOnShape, shapeGeom } from '@/lib/geo/project';
import { vehicleStopIndex } from './predict';

export type VehicleProgress = {
  /** Distance along the pattern's shape, metres (Pattern.distM units). */
  distM: number;
  /** Last stop at or behind the bus. */
  prevIndex: number;
  /** Next stop ahead (equals prevIndex at the end, or when stopped at a stop). */
  nextIndex: number;
  /** 0–1 between prevIndex and nextIndex. */
  fraction: number;
  /** The feed says the bus is stopped at prevIndex. */
  atStop: boolean;
  /** Metres from the route line (large = GPS glitch or detour). Undefined without a shape. */
  offRouteM?: number;
};

/** Last index with distM[i] ≤ d (distM is non-decreasing along a pattern). */
function stopAtOrBefore(distM: number[], d: number): number {
  let lo = 0;
  let hi = distM.length - 1;
  if (d < distM[0]) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (distM[mid] <= d) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function between(p: Pattern, distM: number, atStop: boolean, offRouteM?: number): VehicleProgress {
  const last = p.stopIds.length - 1;
  const prevIndex = Math.min(stopAtOrBefore(p.distM, distM), last);
  const nextIndex = atStop || prevIndex === last ? prevIndex : prevIndex + 1;
  const span = p.distM[nextIndex] - p.distM[prevIndex];
  const fraction = span > 0 ? Math.max(0, Math.min(1, (distM - p.distM[prevIndex]) / span)) : 0;
  return { distM, prevIndex, nextIndex, fraction, atStop, offRouteM };
}

export function vehicleProgress(
  v: RtVehicle,
  p: Pattern,
  shape: ShapeData | undefined,
): VehicleProgress | null {
  const idx = vehicleStopIndex(p, v);

  // Stopped at a known stop: trust the feed over GPS.
  if (v.status === 'STOPPED_AT' && idx !== undefined) {
    return between(p, p.distM[idx], true);
  }

  if (shape) {
    // Hint: just before the stop the bus is heading to.
    const hint = idx !== undefined ? p.distM[idx] - 1 : undefined;
    const proj = projectOnShape(shapeGeom(shape), [v.lat, v.lon], hint);
    if (proj) {
      let d = proj.distM;
      // Don't let GPS jitter put the bus past the stop it's heading to, or
      // behind the stop it just left.
      if (idx !== undefined) {
        d = Math.min(d, p.distM[idx]);
        if (idx > 0) d = Math.max(d, p.distM[idx - 1]);
      }
      return between(p, d, false, Math.round(proj.offM));
    }
  }

  // No shape: halfway between the previous stop and the one it's heading to.
  if (idx !== undefined) {
    const prev = Math.max(0, idx - 1);
    return between(p, (p.distM[prev] + p.distM[idx]) / 2, false);
  }
  return null;
}
