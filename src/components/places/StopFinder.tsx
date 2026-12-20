import { useEffect, useState } from 'react';
import type { RouteInfo, StopInfo } from '@/data/types';
import { useGeolocation } from '@/hooks/useGeolocation';
import { useNearbyStops } from '@/hooks/useNearbyStops';
import type { Origin } from '@/lib/places';
import { GeoMessage, NearMeButton } from './NearMeButton';
import { NearbyMap } from './NearbyMap';
import { NearbyStopList, nearbyNote, OriginBanner } from './NearbyStopList';
import { PlaceStopSearch } from './PlaceStopSearch';

/**
 * Find a stop to start from (Phase 14): stops near you, or near a place or
 * street you search for, or a stop by name or number. Everything is worked
 * out on the device.
 */
export function StopFinder({
  stops,
  stopById,
  routeById,
  onPick,
}: {
  stops: readonly StopInfo[];
  stopById: ReadonlyMap<string, StopInfo>;
  routeById: ReadonlyMap<string, RouteInfo>;
  onPick: (stopId: string) => void;
}) {
  const [origin, setOrigin] = useState<Origin>();
  const geo = useGeolocation();
  const nearby = useNearbyStops(origin, stops);

  // A fresh position from "Near me" becomes the origin.
  useEffect(() => {
    if (geo.status === 'ok' && geo.point) setOrigin({ kind: 'me', point: geo.point, accuracyM: geo.accuracyM ?? 0 });
  }, [geo.status, geo.point, geo.accuracyM]);

  return (
    <div className="space-y-3">
      <PlaceStopSearch
        stops={stops}
        routeById={routeById}
        preload
        onStop={(s) => onPick(s.id)}
        onPlace={(place) => {
          geo.reset();
          setOrigin({ kind: 'place', place });
        }}
        aside={<NearMeButton status={geo.status} label="Near me" className="btn-secondary shrink-0" onClick={geo.request} />}
      />
      <GeoMessage status={geo.status} />

      {origin ? (
        <div className="space-y-3">
          <OriginBanner
            origin={origin}
            onClear={() => {
              setOrigin(undefined);
              geo.reset();
            }}
          />
          {nearby.list === undefined ? (
            <p className="text-sm text-ink-500">Finding stops…</p>
          ) : nearby.list.length === 0 ? (
            <p className="card px-4 py-3 text-sm text-ink-500">No bus stops found.</p>
          ) : (
            <>
              <NearbyMap origin={origin} items={nearby.list} stopById={stopById} routeById={routeById} onStopClick={onPick} />
              <p className="text-xs text-ink-500 dark:text-ink-400">{nearbyNote(nearby.within, true)} Tap a stop to start there.</p>
              <NearbyStopList items={nearby.list} stopById={stopById} routeById={routeById} onPick={onPick} />
            </>
          )}
        </div>
      ) : (
        <p className="text-xs text-ink-500 dark:text-ink-400">
          Search for a place (“VIU”, “Woodgrove Centre”), a street or a stop, or tap Near me. Your location and searches
          stay on this device.
        </p>
      )}
    </div>
  );
}
