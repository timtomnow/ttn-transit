// The stops near an origin (you or a place), with the routes and directions
// you can catch at each (Phase 14). Loads the route files of the routes
// nearby; the maths is in lib/places/nearby.

import { useMemo } from 'react';
import { useSchedule } from '@/data/hooks';
import type { StopInfo } from '@/data/types';
import { nearestByDirection, originPoints, routesAt, stopsNear, type NearStopCatches, type Origin } from '@/lib/places';

export type NearbyStops = {
  /** Nearest stop per route + direction, nearest first; undefined while loading. */
  list?: NearStopCatches[];
  /** False when nothing is within 1 km and `list` holds the closest stops instead. */
  within: boolean;
};

export function useNearbyStops(origin: Origin | undefined, stops: readonly StopInfo[] | undefined): NearbyStops {
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);
  const near = useMemo(
    () => (origin && stops ? stopsNear(originPoints(origin), stops.filter((s) => s.routes.length)) : undefined),
    [origin, stops],
  );
  const routeIds = useMemo(() => (near ? routesAt(near.stops, stopById) : []), [near, stopById]);
  const { data: ctx } = useSchedule(routeIds.length ? routeIds : null);
  const list = useMemo(() => {
    // The loader keeps the previous origin's routes while loading: wait for ours.
    if (!near || !ctx || routeIds.some((r) => !ctx.routes.has(r))) return undefined;
    return nearestByDirection(
      routeIds.map((r) => ctx.routes.get(r)!),
      near.stops,
    );
  }, [near, ctx, routeIds]);
  return { list: near && !routeIds.length ? [] : list, within: near?.within ?? true };
}
