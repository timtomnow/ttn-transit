import { useMemo } from 'react';
import type { RouteInfo, StopInfo } from '@/data/types';
import { TransitMap } from '@/components/map';
import { boundsOf, latLonPoints, placePin, stopPoints, type VehicleMarker } from '@/lib/map';
import { originPoints, type NearStop, type Origin } from '@/lib/places';

/** A small map of the stops near you or a place, with a pin on the place. */
export function NearbyMap({
  origin,
  items,
  stopById,
  routeById,
  onStopClick,
  vehicles,
  vehiclesStale,
  className = 'h-52 w-full overflow-hidden rounded-2xl md:h-72',
}: {
  origin: Origin;
  items: readonly NearStop[];
  stopById: ReadonlyMap<string, StopInfo>;
  routeById: ReadonlyMap<string, RouteInfo>;
  onStopClick?: (stopId: string) => void;
  /** Live buses to draw (route buses and trip-less "*" ones). */
  vehicles?: readonly VehicleMarker[];
  vehiclesStale?: boolean;
  className?: string;
}) {
  const ids = useMemo(() => items.map((i) => i.stopId), [items]);
  const stops = useMemo(() => stopPoints(ids, stopById, routeById), [ids, stopById, routeById]);
  const pins = useMemo(
    () => (origin.kind === 'place' ? placePin(origin.place.name, [...origin.place.points]) : undefined),
    [origin],
  );
  // Frame the stops and where you are, or the place's pin (a long street
  // would zoom out too far: its stops are enough).
  const bounds = useMemo(
    () => boundsOf(stops, pins ?? latLonPoints(origin.kind === 'me' ? [...originPoints(origin)] : [])),
    [stops, pins, origin],
  );
  return (
    <TransitMap
      className={className}
      label={`Map of the stops ${origin.kind === 'me' ? 'near you' : `near ${origin.place.name}`}. Tap a stop to choose it.`}
      stops={stops}
      pins={pins}
      vehicles={vehicles}
      vehiclesStale={vehiclesStale}
      fitBounds={bounds}
      showLocate
      cooperativeGestures
      onStopClick={(id) => id && onStopClick?.(id)}
    />
  );
}
