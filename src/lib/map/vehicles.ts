// Live buses on the map: where to draw each one, which way it points, and how
// to glide it from its previous position when new data arrives. Pure.
//
// Honesty rule: a marker only ever moves between positions the feed actually
// reported. We tween to the new report; we never extrapolate ahead of it.

import type { RouteInfo, ShapeData } from '@/data/types';
import type { RtVehicle } from '@/data/realtimeTypes';
import type { ScheduleContext } from '@/lib/schedule/context';
import { locateVehicle } from '@/lib/realtime/merge';
import { pointAtDistance, shapeGeom } from '@/lib/geo/project';
import { routeColors, type Feature, type FeatureCollection, type PointGeometry } from './geojson';

/** Buses within this distance of their route line are drawn on the line. */
export const SNAP_MAX_M = 40;
/** Glide along the route line only for moves up to this far; else a straight line. */
export const MAX_TRACK_TWEEN_M = 1500;

/** Where a marker is drawn. `track` = it sits on a route shape at `distM`. */
export type MarkerPose = {
  lat: number;
  lon: number;
  /** Degrees clockwise from north; undefined = unknown (draw no arrow). */
  bearing?: number;
  track?: { key: string; shape: ShapeData; distM: number };
};

export type VehicleMarker = MarkerPose & {
  id: string;
  routeId?: string;
  /** Route number to print on the marker; '*' for a bus reporting no trip and no route. */
  label: string;
  color: string;
  textColor: string;
  /** False = "live bus, trip unknown": we couldn't tie it to a scheduled trip. */
  tripKnown: boolean;
};

/**
 * Markers for live vehicles. A bus matched to its trip and close to the route
 * line is drawn on the line, pointing along it (only ~half of BC Transit's
 * buses send a heading, and GPS wobbles). Others are drawn at their raw GPS
 * position with the feed's heading, if any.
 */
export function vehicleMarkers(
  ctx: ScheduleContext | undefined,
  vehicles: readonly RtVehicle[],
  routes: ReadonlyMap<string, RouteInfo>,
  snapMaxM = SNAP_MAX_M,
): VehicleMarker[] {
  return vehicles.map((v) => {
    const route = v.routeId ? routes.get(v.routeId) : undefined;
    const base = {
      id: v.id,
      routeId: v.routeId,
      label: route?.short ?? (!v.routeId && !v.tripId ? '*' : ''),
      ...routeColors(route),
      lat: v.lat,
      lon: v.lon,
      bearing: v.bearing,
    };
    const loc = ctx ? locateVehicle(ctx, v) : null;
    if (!loc) return { ...base, tripKnown: false };
    const prog = loc.progress;
    const shape = ctx!.routes.get(v.routeId!)?.shapes[loc.pattern.shapeId];
    const onLine = prog && (prog.atStop || (prog.offRouteM ?? Infinity) <= snapMaxM);
    if (!prog || !shape || !onLine) return { ...base, tripKnown: true };
    const at = pointAtDistance(shapeGeom(shape), prog.distM);
    if (!at) return { ...base, tripKnown: true };
    return {
      ...base,
      tripKnown: true,
      lat: at.point[0],
      lon: at.point[1],
      bearing: at.bearing,
      track: { key: `${v.routeId}|${loc.pattern.shapeId}`, shape, distM: prog.distM },
    };
  });
}

/** Shortest-way-round angle interpolation, result in [0, 360). */
export function lerpAngle(a: number, b: number, t: number): number {
  const d = ((((b - a) % 360) + 540) % 360) - 180;
  return (((a + d * t) % 360) + 360) % 360;
}

export const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * The pose a fraction `t` (0–1) of the way from `from` to `to`. When both are
 * on the same route line and not too far apart, the marker follows the road
 * instead of cutting corners.
 */
export function tweenPose(from: MarkerPose, to: MarkerPose, t: number): MarkerPose {
  if (t >= 1) return to;
  if (t <= 0) return from;
  const ft = from.track;
  const tt = to.track;
  if (ft && tt && ft.key === tt.key && Math.abs(tt.distM - ft.distM) <= MAX_TRACK_TWEEN_M) {
    const distM = ft.distM + (tt.distM - ft.distM) * t;
    const at = pointAtDistance(shapeGeom(tt.shape), distM);
    if (at) return { lat: at.point[0], lon: at.point[1], bearing: at.bearing, track: { ...tt, distM } };
  }
  return {
    lat: from.lat + (to.lat - from.lat) * t,
    lon: from.lon + (to.lon - from.lon) * t,
    bearing:
      from.bearing !== undefined && to.bearing !== undefined
        ? lerpAngle(from.bearing, to.bearing, t)
        : (to.bearing ?? from.bearing),
  };
}

export type VehicleProps = {
  id: string;
  label: string;
  color: string;
  textColor: string;
  /** Icon image id: an arrow when the heading is known, a plain dot otherwise. */
  icon: string;
  bearing: number;
  tripKnown: boolean;
};

/** Image id for a vehicle marker of this colour; the map draws it on demand (see components/map/icons). */
export function vehicleIconId(color: string, hasBearing: boolean): string {
  return `nansit-bus:${hasBearing ? 'arrow' : 'dot'}:${color.replace('#', '')}`;
}

/** GeoJSON for markers at their current (possibly mid-tween) poses. */
export function vehicleFeatures(
  markers: readonly VehicleMarker[],
  poses?: ReadonlyMap<string, MarkerPose>,
): FeatureCollection<PointGeometry, VehicleProps> {
  return {
    type: 'FeatureCollection',
    features: markers.map((m): Feature<PointGeometry, VehicleProps> => {
      const p = poses?.get(m.id) ?? m;
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: {
          id: m.id,
          label: m.label,
          color: m.color,
          textColor: m.textColor,
          icon: vehicleIconId(m.color, p.bearing !== undefined),
          bearing: p.bearing ?? 0,
          tripKnown: m.tripKnown,
        },
      };
    }),
  };
}
