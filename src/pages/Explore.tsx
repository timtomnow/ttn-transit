// Explore bus routes (Phase 6): favourites first, then all routes, with live
// bus and alert counts. Typing searches routes (number or name), stops, and
// (Phase 14) places and streets, which open "Stops near …".

import { useMemo, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ChevronRight, LocateFixed, Map as MapIcon, MapPin, Search, Star, X } from 'lucide-react';
import type { RouteInfo } from '@/data/types';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { RouteChip } from '@/components/ui/RouteChip';
import { FavouriteButton } from '@/components/ui/FavouriteButton';
import { DataAge } from '@/components/realtime/DataAge';
import { useRoutes, useStops } from '@/data/hooks';
import { useFavouriteRouteIds } from '@/db/repo';
import { useNow, useRealtime } from '@/hooks/useRealtime';
import { alertCountsByRoute, busesByRoute } from '@/lib/realtime';
import { searchRoutes, searchStops } from '@/lib/search';
import { usePlaceSearch } from '@/hooks/usePlaceSearch';
import { PlaceHits } from '@/components/places/PlaceHits';

const ALL_ROUTES: readonly string[] = []; // [] = every route

export function Explore() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const query = params.get('q') ?? '';
  const setQuery = (q: string) => setParams(q ? { q } : {}, { replace: true });

  const { data: routes, error, loading } = useRoutes();
  const { data: stops } = useStops();
  const favIds = useFavouriteRouteIds();
  // Buses + alerts only: the list doesn't need arrival predictions.
  const rt = useRealtime(routes ? ALL_ROUTES : null, { feeds: 'positions' });
  const now = useNow(rt.clockOffsetMs, 15_000);
  const mock = !!(rt.data?.meta.vehicles && 'mock' in rt.data.meta.vehicles && rt.data.meta.vehicles.mock);

  const buses = useMemo(() => (rt.index ? busesByRoute(rt.index.vehicles) : undefined), [rt.index]);
  const alertCounts = useMemo(
    () => (rt.index && routes ? alertCountsByRoute(rt.index.data.alerts, routes.map((r) => r.id), now) : undefined),
    [rt.index, routes, now],
  );

  const favSet = useMemo(() => new Set(favIds), [favIds]);
  const favourites = useMemo(() => routes?.filter((r) => favSet.has(r.id)) ?? [], [routes, favSet]);
  const routeHits = useMemo(() => (routes ? searchRoutes(routes, query) : []), [routes, query]);
  const stopHits = useMemo(() => (stops ? searchStops(stops, query) : []), [stops, query]);
  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const { hits: placeHits } = usePlaceSearch(query, { limit: 5 });

  const row = (r: RouteInfo) => (
    <RouteRow
      key={r.id}
      route={r}
      favourite={favSet.has(r.id)}
      buses={buses ? (buses.get(r.id) ?? 0) : undefined}
      alerts={alertCounts?.get(r.id)}
    />
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Explore bus routes and stops" />

      <div className="grid grid-cols-2 gap-2">
        <Link to="/explore/map" className="btn-secondary">
          <MapIcon size={16} /> All buses map
        </Link>
        <Link to="/explore/near" className="btn-secondary">
          <LocateFixed size={16} /> Stops near me
        </Link>
      </div>

      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
        <input
          className="input pl-9 pr-9 [&::-webkit-search-cancel-button]:appearance-none"
          type="search"
          inputMode="search"
          placeholder="Route, stop or place"
          aria-label="Search routes, stops and places"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-ink-400 hover:text-ink-600"
            onClick={() => setQuery('')}
            aria-label="Clear search"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <DataAge status={rt.status} ageSec={rt.ageSec} mock={mock} />

      {error ? (
        <EmptyState
          icon={AlertTriangle}
          title="Couldn’t load routes"
          description="The schedule hasn’t been saved on this device yet. Connect to the internet and try again."
          action={
            <button className="btn-secondary" onClick={() => window.location.reload()}>
              Try again
            </button>
          }
        />
      ) : loading || !routes ? (
        <p className="text-sm text-ink-500">Loading routes…</p>
      ) : query.trim() ? (
        <>
          <Section title="Routes">
            {routeHits.length ? (
              <ul className="card divide-y divide-ink-100 dark:divide-ink-800">{routeHits.map(row)}</ul>
            ) : (
              <p className="text-sm text-ink-500">No routes match “{query.trim()}”.</p>
            )}
          </Section>
          {stopHits.length > 0 && (
            <Section title="Stops">
              <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
                {stopHits.map((s) => (
                  <li key={s.id}>
                    <Link
                      to={`/explore/stop/${encodeURIComponent(s.id)}`}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-ink-50 dark:hover:bg-ink-800/50"
                    >
                      <MapPin size={18} className="shrink-0 text-ink-400" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{s.name}</span>
                        <span className="flex flex-wrap items-center gap-1 pt-1 text-xs text-ink-500">
                          #{s.code}
                          {s.routes.map((id) => {
                            const r = routeById.get(id);
                            return r && <RouteChip key={id} route={r} size="sm" />;
                          })}
                        </span>
                      </span>
                      <ChevronRight size={16} className="shrink-0 text-ink-300" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {placeHits.length > 0 && (
            <Section title="Stops near a place or street">
              <PlaceHits
                hits={placeHits}
                onPick={(h) => navigate(`/explore/near?place=${encodeURIComponent(h.place.id)}`)}
              />
            </Section>
          )}
        </>
      ) : routes.length === 0 ? (
        <EmptyState icon={MapIcon} title="No routes found" />
      ) : (
        <>
          <Section title="Favourites" icon={Star}>
            {favourites.length ? (
              <ul className="card divide-y divide-ink-100 dark:divide-ink-800">{favourites.map(row)}</ul>
            ) : (
              <p className="rounded-2xl border border-dashed border-ink-200 px-4 py-3 text-sm text-ink-500 dark:border-ink-800 dark:text-ink-400">
                Tap the <Star size={14} className="inline -translate-y-px" aria-label="star" /> next to a route to
                keep it here.
              </p>
            )}
          </Section>
          <Section title="All routes">
            <ul className="card divide-y divide-ink-100 dark:divide-ink-800">{routes.map(row)}</ul>
          </Section>
        </>
      )}
    </div>
  );
}

function Section({ title, icon: Icon, children }: { title: string; icon?: typeof Star; children: ReactNode }) {
  return (
    <section>
      <h2 className="label mb-2 flex items-center gap-1.5">
        {Icon && <Icon size={13} />}
        {title}
      </h2>
      {children}
    </section>
  );
}

function RouteRow({
  route,
  favourite,
  buses,
  alerts,
}: {
  route: RouteInfo;
  favourite: boolean;
  /** Undefined = live data not available (don't claim "0 buses"). */
  buses?: number;
  alerts?: number;
}) {
  const live = buses !== undefined;
  return (
    <li className="flex items-center pr-3">
      <Link
        to={`/explore/route/${encodeURIComponent(route.id)}`}
        className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-2 hover:bg-ink-50 dark:hover:bg-ink-800/50"
      >
        <RouteChip route={route} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{route.long}</span>
          {(live || !!alerts) && (
            <span className="flex flex-wrap items-center gap-x-3 text-xs text-ink-500 dark:text-ink-400">
              {live && (
                <span className={buses ? 'text-emerald-700 dark:text-emerald-400' : ''}>
                  {buses ? `${buses} bus${buses === 1 ? '' : 'es'} live` : 'No buses live'}
                </span>
              )}
              {!!alerts && (
                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                  <AlertTriangle size={12} />
                  {alerts} alert{alerts === 1 ? '' : 's'}
                </span>
              )}
            </span>
          )}
        </span>
      </Link>
      <FavouriteButton routeId={route.id} routeName={`route ${route.short}`} on={favourite} />
    </li>
  );
}
