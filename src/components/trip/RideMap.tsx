import { useMemo } from 'react';
import type { RouteFile, RouteInfo, StopInfo } from '@/data/types';
import { TransitMap } from '@/components/map';
import { boundsOf, legSegments, tripPins } from '@/lib/map';

/** A bus of a ride: its routes and stop ids. */
export type RideLeg = { routeIds: readonly string[]; board: string; alight: string };

const stopRef = (stopId: string) => ({ kind: 'stop' as const, stopId });

/**
 * A ride on a map: each bus's part of its route (in the route's colour), with
 * lettered stops (A/B, then C/D, E/F for changes). No live buses: it shows
 * the path, for previews (Trip by location suggestions, the trips list).
 */
export function RideMap({
  legs,
  files,
  routeById,
  stopById,
  className = 'h-48 w-full overflow-hidden rounded-xl md:h-64',
  label = 'Map of this ride',
}: {
  legs: readonly RideLeg[];
  files: Iterable<RouteFile>;
  routeById: ReadonlyMap<string, RouteInfo>;
  stopById: ReadonlyMap<string, StopInfo>;
  className?: string;
  label?: string;
}) {
  const key = legs.map((l) => `${l.routeIds.join(',')}:${l.board}:${l.alight}`).join('|');
  const tripLegs = useMemo(
    () => legs.map((l) => ({ routeIds: [...l.routeIds], board: stopRef(l.board), alight: stopRef(l.alight) })),
    // legs by value (callers often rebuild them every render)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  const fileList = useMemo(() => [...files], [files]);
  const lines = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: tripLegs.flatMap((l) => legSegments(fileList, l, routeById).features),
    }),
    [tripLegs, fileList, routeById],
  );
  const pins = useMemo(() => tripPins(tripLegs, stopById), [tripLegs, stopById]);
  const bounds = useMemo(() => boundsOf(lines, pins), [lines, pins]);
  return <TransitMap className={className} label={label} lines={lines} pins={pins} fitBounds={bounds} cooperativeGestures />;
}
