// Stops near you or near a place (Phase 14): /explore/near (your location)
// and /explore/near?place=<id> (a place or street from Explore's search).
// The nearest stop for each route and direction, with a map. Your location
// is asked for when this screen opens from "Stops near me", and stays in
// memory on the device (never in the URL, never sent).

import { useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, MapPin } from 'lucide-react';
import { BackLink } from '@/components/ui/BackLink';
import { EmptyState } from '@/components/ui/EmptyState';
import { GeoMessage, NearMeButton } from '@/components/places/NearMeButton';
import { NearbyMap } from '@/components/places/NearbyMap';
import { NearbyStopList, nearbyNote, OriginBanner } from '@/components/places/NearbyStopList';
import { usePlaces, useRoutes, useStops } from '@/data/hooks';
import { useGeolocation } from '@/hooks/useGeolocation';
import { useNearbyStops } from '@/hooks/useNearbyStops';
import type { Origin } from '@/lib/places';

export function ExploreNear() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const placeId = params.get('place');
  const { data: routes } = useRoutes();
  const { data: stops, error } = useStops();
  const { data: places, error: placesError } = usePlaces(!!placeId);
  const geo = useGeolocation();
  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);

  // "Stops near me": ask once on arrival (you tapped the button to get here).
  const request = geo.request;
  useEffect(() => {
    if (!placeId) request();
  }, [placeId, request]);

  const place = useMemo(() => (placeId ? places?.find((p) => p.id === placeId) : undefined), [placeId, places]);
  const origin = useMemo<Origin | undefined>(
    () =>
      place
        ? { kind: 'place', place }
        : !placeId && geo.status === 'ok' && geo.point
          ? { kind: 'me', point: geo.point, accuracyM: geo.accuracyM ?? 0 }
          : undefined,
    [place, placeId, geo.status, geo.point, geo.accuracyM],
  );
  const nearby = useNearbyStops(origin, stops);
  const toStop = (id: string) => `/explore/stop/${encodeURIComponent(id)}`;

  const title = placeId ? `Stops near ${place?.name ?? 'a place'}` : 'Stops near you';
  return (
    <div className="space-y-4">
      <div>
        <BackLink fallback="/explore" label="Explore" />
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      </div>

      {error ? (
        <EmptyState icon={AlertTriangle} title="Couldn’t load stops" description="Connect to the internet and try again." />
      ) : placeId && placesError ? (
        <EmptyState icon={AlertTriangle} title="Couldn’t load the place list" description="Connect to the internet and try again." />
      ) : placeId && places && !place ? (
        <EmptyState icon={MapPin} title="Place not found" description="It may have been removed from the place list. Search again on Explore." />
      ) : !placeId && geo.status !== 'ok' ? (
        <div className="space-y-3">
          <GeoMessage status={geo.status} />
          {geo.status === 'locating' || geo.status === 'idle' ? (
            <p className="text-sm text-ink-500">Finding your location…</p>
          ) : (
            <NearMeButton status={geo.status} label="Try again" onClick={geo.request} />
          )}
        </div>
      ) : !origin || !stops || nearby.list === undefined ? (
        <p className="text-sm text-ink-500">Finding stops…</p>
      ) : nearby.list.length === 0 ? (
        <EmptyState icon={MapPin} title="No bus stops found" />
      ) : (
        <>
          <OriginBanner origin={origin} showTitle={false} />
          <NearbyMap
            origin={origin}
            items={nearby.list}
            stopById={stopById}
            routeById={routeById}
            onStopClick={(id) => navigate(toStop(id))}
          />
          <p className="text-xs text-ink-500 dark:text-ink-400">{nearbyNote(nearby.within, true)}</p>
          <NearbyStopList items={nearby.list} stopById={stopById} routeById={routeById} linkTo={toStop} />
          {origin.kind === 'me' && (
            <NearMeButton status={geo.status} label="Update my location" className="btn-ghost w-full" onClick={geo.request} />
          )}
        </>
      )}
    </div>
  );
}
