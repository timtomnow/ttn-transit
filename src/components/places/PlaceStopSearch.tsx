import { useMemo, useState, type ReactNode } from 'react';
import { MapPin, Search, X } from 'lucide-react';
import type { RouteInfo, StopInfo } from '@/data/types';
import type { Place } from '@/data/placeTypes';
import { RouteChip } from '@/components/ui/RouteChip';
import { usePlaceSearch } from '@/hooks/usePlaceSearch';
import { searchStops } from '@/lib/search';
import { PlaceHits } from './PlaceHits';

/**
 * One search box for stops (name or sign number) and places/streets, with
 * the results listed under it (Phase 14). Picking one clears the box. All
 * searching happens on the device.
 */
export function PlaceStopSearch({
  stops,
  routeById,
  onStop,
  onPlace,
  placeholder = 'Place or stop',
  label = 'Search for a place, street or stop',
  stopsTitle = 'Stops',
  placesTitle = 'Places and streets',
  preload = false,
  aside,
}: {
  stops: readonly StopInfo[];
  routeById: ReadonlyMap<string, RouteInfo>;
  onStop: (stop: StopInfo) => void;
  onPlace: (place: Place) => void;
  placeholder?: string;
  label?: string;
  stopsTitle?: string;
  placesTitle?: string;
  /** Fetch the place list straight away (the box is the screen's main control). */
  preload?: boolean;
  /** Shown beside the box, e.g. a "Near me" button. */
  aside?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const { hits, loading, error } = usePlaceSearch(query, { preload, limit: 5 });
  const stopHits = useMemo(() => searchStops(stops, query, 4), [stops, query]);
  const q = query.trim();

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
          <input
            className="input pl-9 pr-9 [&::-webkit-search-cancel-button]:appearance-none"
            type="search"
            placeholder={placeholder}
            aria-label={label}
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
        {aside}
      </div>

      {q.length >= 2 && (
        <div className="space-y-3">
          {stopHits.length > 0 && (
            <section>
              <h3 className="label mb-2">{stopsTitle}</h3>
              <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
                {stopHits.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        onStop(s);
                      }}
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
            <h3 className="label mb-2">{placesTitle}</h3>
            {hits.length > 0 ? (
              <PlaceHits
                hits={hits}
                onPick={(h) => {
                  setQuery('');
                  onPlace(h.place);
                }}
              />
            ) : (
              <p className="text-sm text-ink-500 dark:text-ink-400">
                {error
                  ? 'The place list couldn’t be loaded. Check your connection.'
                  : loading
                    ? 'Loading places…'
                    : `No places match “${q}”.`}
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

/** A stop as a place, so "stops near this stop" works like "stops near VIU". */
export function stopAsPlace(s: StopInfo): Place {
  return {
    id: `stop:${s.id}`,
    kind: 'place',
    name: s.name,
    category: 'Bus stop',
    aliases: [],
    detail: `#${s.code}`,
    points: [[s.lat, s.lon]],
  };
}
