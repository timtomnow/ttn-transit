import { useEffect, useMemo, useState } from 'react';
import { MapPin, Search, X } from 'lucide-react';
import type { RouteInfo, StopInfo } from '@/data/types';
import { RouteChip } from '@/components/ui/RouteChip';
import { useGeolocation } from '@/hooks/useGeolocation';
import { useNearbyStops } from '@/hooks/useNearbyStops';
import { usePlaceSearch } from '@/hooks/usePlaceSearch';
import type { Origin } from '@/lib/places';
import { searchStops } from '@/lib/search';
import { GeoMessage, NearMeButton } from './NearMeButton';
import { NearbyMap } from './NearbyMap';
import { NearbyStopList, nearbyNote, OriginBanner } from './NearbyStopList';
import { PlaceHits } from './PlaceHits';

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
  const [query, setQuery] = useState('');
  const [origin, setOrigin] = useState<Origin>();
  const geo = useGeolocation();
  const { hits, loading: placesLoading, error: placesError } = usePlaceSearch(query, { preload: true });
  const stopHits = useMemo(() => searchStops(stops, query, 5), [stops, query]);
  const nearby = useNearbyStops(origin, stops);

  // A fresh position from "Stops near me" becomes the origin.
  useEffect(() => {
    if (geo.status === 'ok' && geo.point) setOrigin({ kind: 'me', point: geo.point, accuracyM: geo.accuracyM ?? 0 });
  }, [geo.status, geo.point, geo.accuracyM]);

  const q = query.trim();
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
          <input
            className="input pl-9 pr-9 [&::-webkit-search-cancel-button]:appearance-none"
            type="search"
            placeholder="Place or stop"
            aria-label="Search for a place, street or stop"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-ink-400"
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              <X size={16} />
            </button>
          )}
        </div>
        <NearMeButton
          status={geo.status}
          label="Near me"
          className="btn-secondary shrink-0"
          onClick={() => {
            setQuery('');
            geo.request();
          }}
        />
      </div>
      <GeoMessage status={geo.status} />

      {q.length >= 2 ? (
        <div className="space-y-3">
          {stopHits.length > 0 && (
            <section>
              <h3 className="label mb-2">Stops</h3>
              <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
                {stopHits.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => onPick(s.id)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink-50 dark:hover:bg-ink-800/50"
                    >
                      <MapPin size={18} className="shrink-0 text-ink-400" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{s.name}</span>
                        <span className="flex flex-wrap items-center gap-1 pt-1 text-xs text-ink-500 dark:text-ink-400">
                          #{s.code}
                          {s.routes.map((id) => {
                            const r = routeById.get(id);
                            return r && <RouteChip key={id} route={r} size="sm" />;
                          })}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h3 className="label mb-2">Places and streets</h3>
            {hits.length > 0 ? (
              <PlaceHits
                hits={hits}
                onPick={(h) => {
                  setQuery('');
                  geo.reset();
                  setOrigin({ kind: 'place', place: h.place });
                }}
              />
            ) : (
              <p className="text-sm text-ink-500 dark:text-ink-400">
                {placesError ? 'The place list couldn’t be loaded. Check your connection.' : placesLoading ? 'Loading places…' : `No places match “${q}”.`}
              </p>
            )}
          </section>
        </div>
      ) : origin ? (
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
