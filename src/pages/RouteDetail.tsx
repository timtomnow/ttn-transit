// Route detail (Phase 6): direction toggle, map with live buses, alerts and
// cancellations, and the stop list with the next bus at each stop.

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Ban, BusFront, ChevronRight, Plus } from 'lucide-react';
import { BackLink } from '@/components/ui/BackLink';
import { EmptyState } from '@/components/ui/EmptyState';
import { FavouriteButton } from '@/components/ui/FavouriteButton';
import { RouteChip } from '@/components/ui/RouteChip';
import { AlertBanner } from '@/components/realtime/AlertBanner';
import { DataAge } from '@/components/realtime/DataAge';
import { LiveBadge } from '@/components/realtime/LiveBadge';
import { LiveBusNote } from '@/components/realtime/LiveBusNote';
import { TransitMap } from '@/components/map';
import { useRoutes, useSchedule, useStops } from '@/data/hooks';
import { useFavouriteRouteIds } from '@/db/repo';
import { useNow, useRealtime } from '@/hooks/useRealtime';
import { routeStopLists } from '@/lib/schedule';
import { alertsFor, describeBusPosition, nextByStop, routeCancellations, routeUnassigned, splitTripless, triplessNear } from '@/lib/realtime';
import { boundsOf, routeColors, routeLines, routeStops, vehicleMarkers, type PatternFilter } from '@/lib/map';
import { formatClock, formatEta } from '@/lib/format';
import { track } from '@/lib/analytics';

export function RouteDetail() {
  const { routeId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const ids = useMemo(() => [routeId], [routeId]);

  const { data: routes, loading: routesLoading } = useRoutes();
  const { data: stops } = useStops();
  const route = routes?.find((r) => r.id === routeId);

  // Anonymous counter: which routes people look at (route only, never a stop).
  const viewedId = route?.id;
  useEffect(() => {
    if (viewedId) void track('route_viewed', { routeId: viewedId });
  }, [viewedId]);
  const favIds = useFavouriteRouteIds();

  const { data: ctx, error: schedError } = useSchedule(route ? ids : null);
  const rt = useRealtime(route ? ids : null);
  const now = useNow(rt.clockOffsetMs, 15_000);
  const mock = !!(rt.data?.meta.vehicles && 'mock' in rt.data.meta.vehicles && rt.data.meta.vehicles.mock);
  const [pickedBus, setPickedBus] = useState<string>();

  const file = ctx?.routes.get(routeId);
  const lists = useMemo(() => (file ? routeStopLists(file) : []), [file]);
  const dirParam = params.get('dir');
  const list = lists.find((l) => String(l.directionId) === dirParam) ?? lists[0];
  const dir = list?.directionId;

  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);
  const inDir: PatternFilter = useMemo(() => (p) => p.directionId === dir, [dir]);
  const lines = useMemo(() => (file ? routeLines([file], routeById, inDir) : undefined), [file, routeById, inDir]);
  const stopFc = useMemo(() => (file ? routeStops([file], stopById, routeById, inDir) : undefined), [file, stopById, routeById, inDir]);
  const bounds = useMemo(() => (lines ? boundsOf(lines) : null), [lines]);
  // The route's buses (counted), plus trip-less buses near it, drawn as "*".
  const vehicles = useMemo(
    () => vehicleMarkers(ctx, splitTripless(rt.index?.vehicles ?? []).onRoutes, routeById),
    [ctx, rt.index, routeById],
  );
  const tripless = useMemo(() => triplessNear(rt.index?.vehicles ?? [], bounds, 500), [rt.index, bounds]);
  const mapBuses = useMemo(() => [...vehicles, ...vehicleMarkers(ctx, tripless, routeById)], [vehicles, ctx, tripless, routeById]);

  const next = useMemo(
    () =>
      ctx && list
        ? nextByStop(ctx, rt.index, { routeId, directionId: list.directionId, stopIds: list.stops.map((s) => s.stopId), now })
        : undefined,
    [ctx, rt.index, routeId, list, now],
  );
  const alerts = useMemo(() => (rt.index ? alertsFor(rt.index.data.alerts, { routeIds: ids }, now) : []), [rt.index, ids, now]);
  const cancellations = useMemo(() => (ctx ? routeCancellations(ctx, rt.index, routeId, now) : []), [ctx, rt.index, routeId, now]);
  const unassigned = useMemo(() => (ctx ? routeUnassigned(ctx, rt.index, routeId, now) : []), [ctx, rt.index, routeId, now]);

  if (!route) {
    return routesLoading ? (
      <p className="text-sm text-ink-500">Loading…</p>
    ) : (
      <div>
        <BackLink fallback="/explore" label="Routes" />
        <EmptyState icon={AlertTriangle} title="Route not found" description={`There’s no route “${routeId}” in the current schedule.`} />
      </div>
    );
  }

  const color = routeColors(route).color;
  const bus = pickedBus ? rt.index?.vehicles.find((v) => v.id === pickedBus) : undefined;
  const busText = bus ? describeBusPosition(ctx, bus, (id) => stopById.get(id)?.name) : undefined;

  return (
    <div className="space-y-5">
      <div>
        <BackLink fallback="/explore" label="Routes" />
        <header className="flex items-center gap-3">
          <RouteChip route={route} size="lg" />
          <h1 className="min-w-0 flex-1 text-xl font-semibold leading-tight tracking-tight">{route.long}</h1>
          <FavouriteButton routeId={route.id} routeName={`route ${route.short}`} on={favIds.includes(route.id)} size={24} />
        </header>
      </div>

      {lists.length > 1 && (
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-ink-100 p-1 dark:bg-ink-900" role="tablist" aria-label="Direction">
          {lists.map((l) => {
            const active = l.directionId === dir;
            return (
              <button
                key={l.directionId}
                role="tab"
                aria-selected={active}
                onClick={() => setParams({ dir: String(l.directionId) }, { replace: true })}
                className={`rounded-lg px-3 py-2 text-left text-sm leading-tight transition ${
                  active ? 'bg-white font-semibold shadow-sm dark:bg-ink-800' : 'text-ink-500 dark:text-ink-400'
                }`}
              >
                {l.headsigns[0]}
                {l.headsigns.length > 1 && (
                  <span className="block text-xs font-normal text-ink-500">+{l.headsigns.length - 1} more</span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {lists.length === 1 && list && <p className="text-sm text-ink-600 dark:text-ink-400">{list.headsigns.join(' · ')}</p>}

      <DataAge status={rt.status} ageSec={rt.ageSec} mock={mock} />
      <AlertBanner alerts={alerts} />

      {cancellations.length > 0 && (
        <section className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm dark:border-red-900 dark:bg-red-950/40">
          <h2 className="flex items-center gap-2 font-medium">
            <Ban size={16} className="text-red-600" />
            Cancelled trips
          </h2>
          <ul className="mt-1 space-y-0.5 pl-6 text-ink-700 dark:text-ink-300">
            {cancellations.slice(0, 6).map((c) => (
              <li key={`${c.tripId}|${c.serviceDay}`}>
                <span className="tabular-nums">{formatClock(c.startAt)}</span> · {c.headsign}
              </li>
            ))}
            {cancellations.length > 6 && <li className="text-ink-500">and {cancellations.length - 6} more</li>}
          </ul>
        </section>
      )}

      {unassigned.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm dark:border-amber-900 dark:bg-amber-950/40">
          <h2 className="flex items-center gap-2 font-medium">
            <BusFront size={16} className="text-amber-700 dark:text-amber-400" />
            No bus assigned
          </h2>
          <ul className="mt-1 space-y-0.5 pl-6 text-ink-700 dark:text-ink-300">
            {unassigned.map((u) => (
              <li key={`${u.tripId}|${u.serviceDay}`}>
                <span className="tabular-nums">{formatClock(u.startAt)}</span> · {u.headsign}
              </li>
            ))}
          </ul>
          <p className="mt-1 pl-6 text-xs text-ink-600 dark:text-ink-400">
            {unassigned.length === 1
              ? 'Due now, but no bus is reporting on this trip. It may not be running, or its bus isn’t sending its position.'
              : 'Due now, but no bus is reporting on these trips. They may not be running, or their buses aren’t sending their positions.'}{' '}
            {tripless.length > 0 && 'A bus marked * on the map may be one of these, running without being signed in. '}
            Times shown are the timetable’s.
          </p>
        </section>
      )}

      <div>
        <TransitMap
          className="h-64 w-full overflow-hidden rounded-2xl md:h-96"
          label={`Map of route ${route.short}`}
          lines={lines}
          stops={stopFc}
          vehicles={mapBuses}
          vehiclesStale={rt.status === 'stale'}
          fitBounds={bounds}
          showLocate
          cooperativeGestures
          onStopClick={(id) => navigate(`/explore/stop/${encodeURIComponent(id)}`)}
          onVehicleClick={setPickedBus}
        />
        <LiveBusNote status={rt.status} count={vehicles.length} routesLabel={`route ${route.short}`} tripless={tripless.length} />
        {busText ? (
          <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">{busText}</p>
        ) : (
          vehicles.length > 0 && <p className="mt-1 text-xs text-ink-500">Tap a bus to see where it is.</p>
        )}
      </div>

      <div className="space-y-1">
        <Link to={`/trips/new/location?via=${encodeURIComponent(route.id)}`} className="btn-secondary w-full">
          <Plus size={16} /> New trip on route {route.short}
        </Link>
        <p className="text-center text-xs text-ink-500 dark:text-ink-400">
          Or{' '}
          <Link
            to={`/trips/new/route?routes=${encodeURIComponent(route.id)}&step=stops`}
            className="font-medium text-accent underline-offset-2 hover:underline"
          >
            pick its stops yourself
          </Link>
        </p>
      </div>

      <section>
        <h2 className="label mb-2">Stops</h2>
        {schedError && <p className="text-sm text-red-600">{schedError.message}</p>}
        {!list ? (
          <p className="text-sm text-ink-500">Loading stops…</p>
        ) : (
          <ol className="card py-2">
            {list.stops.map((s, i) => {
              const stop = stopById.get(s.stopId);
              const ev = next?.get(s.stopId);
              const first = i === 0;
              const last = i === list.stops.length - 1;
              return (
                <li key={`${s.stopId}:${i}`}>
                  <Link
                    to={`/explore/stop/${encodeURIComponent(s.stopId)}`}
                    className="flex items-stretch gap-3 pr-4 hover:bg-ink-50 dark:hover:bg-ink-800/50"
                  >
                    {/* The route line, with a dot per stop (bigger for timed stops). */}
                    <span className="relative flex w-10 shrink-0 justify-center" aria-hidden>
                      <span
                        className={`absolute w-1 ${first ? 'top-1/2' : 'top-0'} ${last ? 'bottom-1/2' : 'bottom-0'}`}
                        style={{ backgroundColor: color }}
                      />
                      <span
                        className={`relative z-10 self-center rounded-full border-[3px] bg-white dark:bg-ink-900 ${
                          s.timepoint ? 'h-4 w-4' : 'h-2.5 w-2.5 border-2'
                        }`}
                        style={{ borderColor: color }}
                      />
                    </span>
                    <span className={`min-w-0 flex-1 ${s.timepoint ? 'py-3' : 'py-2'}`}>
                      <span className={`block truncate ${s.timepoint ? 'font-semibold' : 'text-sm text-ink-700 dark:text-ink-300'}`}>
                        {stop?.name ?? s.stopId}
                      </span>
                      {s.partial && <span className="block text-xs text-ink-500">Some trips only</span>}
                    </span>
                    <span className="flex shrink-0 flex-col items-end justify-center gap-0.5 py-1 text-right">
                      {ev ? (
                        <>
                          <span className="text-sm font-semibold tabular-nums">{formatEta(ev.prediction.at, now)}</span>
                          <LiveBadge kind={ev.prediction.kind} />
                        </>
                      ) : (
                        next && <span className="text-xs text-ink-500 dark:text-ink-400">No upcoming buses</span>
                      )}
                    </span>
                    <ChevronRight size={14} className="shrink-0 self-center text-ink-300" />
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
