// Stops near you, a place or a stop (Phase 14):
//   /explore/near            your location (asked for when the screen opens)
//   /explore/near?place=<id> a place or street from the place list
//   /explore/near?stop=<id>  a bus stop
// The nearest stop for each route and direction, with a map. A search box
// at the top (stops + places) moves the centre; "Near me" goes back to your
// location. The location stays in memory on the device (never in the URL,
// never sent).

import { useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, MapPin } from 'lucide-react';
import { BackLink } from '@/components/ui/BackLink';
import { EmptyState } from '@/components/ui/EmptyState';
import { GeoMessage, NearMeButton } from '@/components/places/NearMeButton';
import { NearbyMap } from '@/components/places/NearbyMap';
import { NearbyStopList, nearbyNote, OriginBanner } from '@/components/places/NearbyStopList';
import { PlaceStopSearch, stopAsPlace } from '@/components/places/PlaceStopSearch';
import { TripHereButtons } from '@/components/places/TripHereButtons';
import { usePlaces, useRoutes, useStops } from '@/data/hooks';
import { useGeolocation } from '@/hooks/useGeolocation';
import { useNearbyStops } from '@/hooks/useNearbyStops';
import { useRealtime } from '@/hooks/useRealtime';
import { TriplessNote } from '@/components/realtime/LiveBusNote';
import { isTripless } from '@/lib/realtime';
import { vehicleMarkers } from '@/lib/map';
import type { Origin } from '@/lib/places';

const ALL_ROUTES: readonly string[] = []; // [] = every route

export function ExploreNear() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const placeId = params.get('place');
  const stopId = params.get('stop');
  const nearMe = !placeId && !stopId;
  const { data: routes } = useRoutes();
  const { data: stops, error } = useStops();
  const { data: places, error: placesError } = usePlaces(!!placeId);
  const geo = useGeolocation();
  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);

  // Near me: ask on arrival (you tapped "Stops near me" or "Near me" to get here).
  const request = geo.request;
  useEffect(() => {
    if (nearMe) request();
  }, [nearMe, request]);

  const place = useMemo(() => {
    if (placeId) return places?.find((p) => p.id === placeId);
    const s = stopId ? stopById.get(stopId) : undefined;
    return s ? stopAsPlace(s) : undefined;
  }, [placeId, places, stopId, stopById]);
  const origin = useMemo<Origin | undefined>(
    () =>
      place
        ? { kind: 'place', place }
        : nearMe && geo.status === 'ok' && geo.point
          ? { kind: 'me', point: geo.point, accuracyM: geo.accuracyM ?? 0 }
          : undefined,
    [place, nearMe, geo.status, geo.point, geo.accuracyM],
  );
  const nearby = useNearbyStops(origin, stops);

  // Live buses around these stops (buses + alerts only), including trip-less
  // ones drawn as "*" so you can see a bus going by even when its trip isn't known.
  const rt = useRealtime(stops ? ALL_ROUTES : null, { feeds: 'positions' });
  const area = useMemo(() => {
    const pts = (nearby.list ?? []).map((n) => stopById.get(n.stopId)).filter((s) => !!s);
    if (!pts.length) return null;
    const pad = 0.01; // ~1 km
    return {
      s: Math.min(...pts.map((p) => p.lat)) - pad,
      n: Math.max(...pts.map((p) => p.lat)) + pad,
      w: Math.min(...pts.map((p) => p.lon)) - pad * 1.5,
      e: Math.max(...pts.map((p) => p.lon)) + pad * 1.5,
    };
  }, [nearby.list, stopById]);
  const busesHere = useMemo(
    () =>
      area
        ? (rt.index?.vehicles ?? []).filter((v) => v.lat >= area.s && v.lat <= area.n && v.lon >= area.w && v.lon <= area.e)
        : [],
    [rt.index, area],
  );
  const busMarkers = useMemo(() => vehicleMarkers(undefined, busesHere, routeById), [busesHere, routeById]);
  const triplessHere = busesHere.filter(isTripless).length;
  const toStop = (id: string) => `/explore/stop/${encodeURIComponent(id)}`;
  const notFound = (placeId && places && !place) || (stopId && stops && !place);

  const title = nearMe ? 'Stops near you' : `Stops near ${place?.name ?? '…'}`;
  return (
    <div className="space-y-4">
      <div>
        <BackLink fallback="/explore" label="Explore" />
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      </div>

      {stops && (
        <PlaceStopSearch
          stops={stops}
          routeById={routeById}
          label="Search for a place, street or stop to see the stops near it"
          stopsTitle="Stops near a stop"
          placesTitle="Stops near a place or street"
          onStop={(s) => setParams({ stop: s.id })}
          onPlace={(p) => setParams({ place: p.id })}
          aside={
            <NearMeButton
              status={geo.status}
              label="Near me"
              className="btn-secondary shrink-0"
              onClick={() => (nearMe ? geo.request() : setParams({}))}
            />
          }
        />
      )}

      {error ? (
        <EmptyState icon={AlertTriangle} title="Couldn’t load stops" description="Connect to the internet and try again." />
      ) : placeId && placesError ? (
        <EmptyState icon={AlertTriangle} title="Couldn’t load the place list" description="Connect to the internet and try again." />
      ) : notFound ? (
        <EmptyState icon={MapPin} title="Not found" description="It may have been removed. Search again above." />
      ) : nearMe && geo.status !== 'ok' ? (
        geo.status === 'locating' || geo.status === 'idle' ? (
          <p className="text-sm text-ink-500">Finding your location…</p>
        ) : (
          <div className="space-y-3">
            <GeoMessage status={geo.status} />
            <NearMeButton status={geo.status} label="Try again" onClick={geo.request} />
          </div>
        )
      ) : !origin || !stops || nearby.list === undefined ? (
        <p className="text-sm text-ink-500">Finding stops…</p>
      ) : nearby.list.length === 0 ? (
        <EmptyState icon={MapPin} title="No bus stops found" />
      ) : (
        <>
          <OriginBanner origin={origin} showTitle={false} />
          <TripHereButtons at={stopId ? { kind: 'stop', id: stopId } : placeId ? { kind: 'place', id: placeId } : { kind: 'me' }} />
          <NearbyMap
            origin={origin}
            items={nearby.list}
            stopById={stopById}
            routeById={routeById}
            onStopClick={(id) => navigate(toStop(id))}
            vehicles={busMarkers}
            vehiclesStale={rt.status === 'stale'}
          />
          {triplessHere > 0 && <TriplessNote count={triplessHere} />}
          <p className="text-xs text-ink-500 dark:text-ink-400">{nearbyNote(nearby.within, true)}</p>
          <NearbyStopList items={nearby.list} stopById={stopById} routeById={routeById} linkTo={toStop} />
        </>
      )}
    </div>
  );
}
