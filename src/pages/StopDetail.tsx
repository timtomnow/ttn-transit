// Stop detail (Phase 6): a route legend, departures by day (Today live,
// later days as a timetable), alerts, and a mini map.

import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Accessibility, AlertTriangle } from 'lucide-react';
import { TripHereButtons } from '@/components/places/TripHereButtons';
import type { RouteInfo } from '@/data/types';
import { BackLink } from '@/components/ui/BackLink';
import { EmptyState } from '@/components/ui/EmptyState';
import { RouteChip } from '@/components/ui/RouteChip';
import { AlertBanner } from '@/components/realtime/AlertBanner';
import { ArrivalRow } from '@/components/realtime/ArrivalRow';
import { DataAge } from '@/components/realtime/DataAge';
import { LiveBusNote } from '@/components/realtime/LiveBusNote';
import { TransitMap } from '@/components/map';
import { useRoutes, useSchedule, useStops } from '@/data/hooks';
import { useNow, useRealtime } from '@/hooks/useRealtime';
import {
  alertsFor,
  boardableHeadsigns,
  findPattern,
  isTripCancellationAlert,
  usable,
  shortHeadsign,
  splitTripless,
  stopDay,
  triplessNear,
  type LiveStopEvent,
} from '@/lib/realtime';
import { boundsAround, extendBounds, routeLines, stopPins, vehicleMarkers, type Bounds, type LngLat } from '@/lib/map';
import { formatClock } from '@/lib/format';
import { addDaysYmd, localParts, weekdayOfYmd } from '@/lib/time';

const NO_ROUTES: readonly string[] = [];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Today, tomorrow, and the day after. */
const DAYS = 3;
const TODAY_FIRST = 15;

export function StopDetail() {
  const { stopId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const dayIndex = Math.min(DAYS - 1, Math.max(0, Number(params.get('day')) || 0));
  const [showAll, setShowAll] = useState(false);

  const { data: stops, loading: stopsLoading } = useStops();
  const { data: routes } = useRoutes();
  const stop = stops?.find((s) => s.id === stopId);
  const routeIds = stop?.routes ?? NO_ROUTES;

  const { data: ctx, error: schedError } = useSchedule(stop ? routeIds : null);
  const rt = useRealtime(stop && routeIds.length ? routeIds : null);
  const now = useNow(rt.clockOffsetMs, 15_000);
  const mock = !!(rt.data?.meta.vehicles && 'mock' in rt.data.meta.vehicles && rt.data.meta.vehicles.mock);

  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);

  const today = localParts(now).ymd;
  const days = useMemo(() => Array.from({ length: DAYS }, (_, k) => addDaysYmd(today, k)), [today]);
  const ymd = days[dayIndex];
  const dayLabel = (k: number) => (k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : WEEKDAYS[weekdayOfYmd(days[k])]);

  const todayDeps = useMemo(() => (ctx ? stopDay(ctx, rt.index, stopId, today, now) : []), [ctx, rt.index, stopId, today, now]);
  const departures = useMemo(
    () => (dayIndex === 0 ? todayDeps : ctx ? stopDay(ctx, rt.index, stopId, ymd, now) : []),
    [dayIndex, todayDeps, ctx, rt.index, stopId, ymd, now],
  );
  const firstTomorrow = useMemo(
    () => (ctx && dayIndex === 0 && departures.length === 0 ? stopDay(ctx, undefined, stopId, days[1], now)[0] : undefined),
    [ctx, dayIndex, departures.length, stopId, days, now],
  );

  // Route legend: what you can catch here, by route.
  const headsigns = useMemo(() => (ctx ? boardableHeadsigns(ctx, stopId) : undefined), [ctx, stopId]);
  /** The row's direction, only when a route leaves here in more than one. */
  const direction = (e: LiveStopEvent) => {
    const r = routeById.get(e.routeId);
    return r && (headsigns?.get(e.routeId)?.length ?? 0) > 1 ? shortHeadsign(e.headsign, r.long) : undefined;
  };

  // Cancellation notices are left out: those buses already show as Canceled.
  const alerts = useMemo(
    () =>
      rt.index
        ? alertsFor(
            rt.index.data.alerts,
            { routeIds, stopIds: [stopId], tripIds: dayIndex === 0 ? departures.map((a) => a.tripId) : [] },
            now,
          ).filter((a) => !isTripCancellationAlert(a))
        : [],
    [rt.index, routeIds, stopId, departures, dayIndex, now],
  );

  const files = useMemo(() => (ctx ? routeIds.map((id) => ctx.routes.get(id)).filter((f) => !!f) : []), [ctx, routeIds]);
  const lines = useMemo(() => routeLines(files, routeById), [files, routeById]);
  const pins = useMemo(() => stopPins({ stop: stopId }, stopById), [stopId, stopById]);
  // The stop's routes' buses (counted); trip-less buses near the stop are added as "*" below.
  const routeBuses = useMemo(() => splitTripless(rt.index?.vehicles ?? []).onRoutes, [rt.index]);
  const vehicles = useMemo(() => vehicleMarkers(ctx, routeBuses, routeById), [ctx, routeBuses, routeById]);
  // Tracked buses on their way to this stop (the next few departures).
  const comingIds = useMemo(() => {
    const ids: string[] = [];
    for (const d of todayDeps) {
      if (d.vehicle && d.prediction.kind !== 'canceled' && !ids.includes(d.vehicle.id)) ids.push(d.vehicle.id);
      if (ids.length >= 3) break;
    }
    return ids;
  }, [todayDeps]);

  // Map view: the stop's streets plus every live bus on its routes. Chosen
  // once per visit, so the map doesn't jump on every update while you pan.
  const [fit, setFit] = useState<{ stopId: string; bounds: Bounds | null; withBuses: boolean }>();
  const live = usable(rt.status);
  useEffect(() => {
    if (!stop) return;
    // Decided already, unless that was before any bus was known: then re-frame
    // once when buses first appear.
    if (fit?.stopId === stop.id && (fit.withBuses || !routeBuses.length)) return;
    if (rt.status === 'loading') return; // wait for data
    // …and for data about THIS stop's routes (the previous stop's can linger while loading).
    if (live && (!ctx || !routeIds.every((r) => ctx.routes.has(r)))) return;
    if (routeBuses.some((v) => v.routeId && !routeIds.includes(v.routeId))) return;
    const here: LngLat = [stop.lon, stop.lat];
    const base = boundsAround(here, 600);
    const pts: LngLat[] = routeBuses.map((v) => [v.lon, v.lat]);
    setFit({ stopId: stop.id, bounds: extendBounds(base, pts), withBuses: pts.length > 0 });
  }, [stop, fit, rt.status, routeBuses, live, ctx, routeIds]);
  const bounds = useMemo(
    () => (fit?.stopId === stopId ? fit.bounds : stop ? boundsAround([stop.lon, stop.lat], 600) : null),
    [fit, stopId, stop],
  );
  const tripless = useMemo(() => triplessNear(rt.index?.vehicles ?? [], bounds, 1000), [rt.index, bounds]);
  const mapBuses = useMemo(() => [...vehicles, ...vehicleMarkers(ctx, tripless, routeById)], [vehicles, ctx, tripless, routeById]);
  const routesLabel = (() => {
    const shorts = routeIds.map((id) => routeById.get(id)?.short ?? id);
    return shorts.length === 1 ? `route ${shorts[0]}` : `routes ${shorts.join(' · ')}`;
  })();

  if (!stop) {
    return stopsLoading ? (
      <p className="text-sm text-ink-500">Loading…</p>
    ) : (
      <div>
        <BackLink fallback="/explore" label="Back" />
        <EmptyState icon={AlertTriangle} title="Stop not found" description={`There’s no stop #${stopId} in the current schedule.`} />
      </div>
    );
  }

  const shown = dayIndex === 0 && !showAll ? departures.slice(0, TODAY_FIRST) : departures;

  return (
    <div className="space-y-5">
      <div>
        <BackLink fallback="/explore" label="Back" />
        <h1 className="text-xl font-semibold leading-tight tracking-tight">{stop.name}</h1>
        <p className="mt-1 flex items-center gap-2 text-sm text-ink-500 dark:text-ink-400">
          Stop #{stop.code}
          {stop.wheelchair === 1 && (
            <span className="inline-flex items-center gap-1" title="Wheelchair accessible">
              <Accessibility size={14} aria-hidden /> Accessible
            </span>
          )}
        </p>
      </div>

      {/* Route legend: the chips below mean these routes and directions. */}
      <ul className="card divide-y divide-ink-100 dark:divide-ink-800" aria-label="Routes at this stop">
        {routeIds.map((id) => {
          const r = routeById.get(id);
          if (!r) return null;
          const hs = headsigns?.get(id);
          return (
            <li key={id}>
              <Link
                to={`/explore/route/${encodeURIComponent(id)}`}
                className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50 dark:hover:bg-ink-800/50"
              >
                <RouteChip route={r} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{r.long}</span>
                  {headsigns && (
                    <span className="block truncate text-xs text-ink-500 dark:text-ink-400">
                      {hs?.length ? hs.map((h) => shortHeadsign(h, r.long)).join(' · ') : 'Ends here (drop-off only)'}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>

      <DataAge status={rt.status} ageSec={rt.ageSec} mock={mock} />
      <AlertBanner alerts={alerts} />

      <section>
        <div className="mb-2 grid grid-cols-3 gap-1 rounded-xl bg-ink-100 p-1 dark:bg-ink-900" role="tablist" aria-label="Day">
          {days.map((d, k) => (
            <button
              key={d}
              role="tab"
              aria-selected={k === dayIndex}
              onClick={() => {
                setShowAll(false);
                setParams(k ? { day: String(k) } : {}, { replace: true });
              }}
              className={`rounded-lg px-2 py-1.5 text-sm transition ${
                k === dayIndex ? 'bg-white font-semibold shadow-sm dark:bg-ink-800' : 'text-ink-500 dark:text-ink-400'
              }`}
            >
              {dayLabel(k)}
            </button>
          ))}
        </div>

        {schedError && <p className="text-sm text-red-600">{schedError.message}</p>}
        {!ctx ? (
          <p className="py-4 text-sm text-ink-500">Loading…</p>
        ) : !routeIds.length ? (
          <p className="py-4 text-sm text-ink-500">No routes serve this stop.</p>
        ) : departures.length === 0 ? (
          <div className="card px-4 py-4 text-sm text-ink-500 dark:text-ink-400">
            {dayIndex === 0 ? 'No more buses today.' : `No buses ${dayLabel(dayIndex).toLowerCase()}.`}
            {firstTomorrow && (
              <button className="ml-1 text-accent underline" onClick={() => setParams({ day: '1' }, { replace: true })}>
                First bus tomorrow: {formatClock(firstTomorrow.at)}
              </button>
            )}
          </div>
        ) : dayIndex === 0 ? (
          <div className="card divide-y divide-ink-100 px-4 dark:divide-ink-800">
            {shown.map((a) => {
              const p = a.progress && !a.progress.atStop ? findPattern(ctx, a.routeId, a.patternId) : undefined;
              const near = p && a.progress ? stopById.get(p.stopIds[a.progress.prevIndex])?.name : undefined;
              const detail = [direction(a), near && `bus near ${near}`].filter(Boolean).join(' · ');
              return (
                <ArrivalRow
                  key={`${a.tripId}:${a.serviceDay}:${a.stopIndex}`}
                  route={routeById.get(a.routeId)}
                  prediction={a.prediction}
                  now={now}
                  detail={detail || undefined}
                />
              );
            })}
            {departures.length > shown.length && (
              <button className="w-full py-3 text-sm font-medium text-accent" onClick={() => setShowAll(true)}>
                Show all {departures.length} for today
              </button>
            )}
          </div>
        ) : (
          <Timetable departures={departures} routeById={routeById} direction={direction} />
        )}
      </section>

      <TransitMap
        className="h-56 w-full overflow-hidden rounded-2xl md:h-80"
        label={`Map around ${stop.name}`}
        lines={lines}
        pins={pins}
        vehicles={mapBuses}
        vehiclesStale={rt.status === 'stale'}
        fitBounds={bounds}
        showLocate
        cooperativeGestures
      />
      <div className="-mt-3">
        <LiveBusNote
          status={rt.status}
          count={vehicles.length}
          routesLabel={routesLabel}
          headingHere={comingIds.length}
          tripless={tripless.length}
        />
      </div>

      <TripHereButtons at={{ kind: 'stop', id: stop.id }} />
    </div>
  );
}

/** A later day: the plain timetable. Every time on it is scheduled. */
function Timetable({
  departures,
  routeById,
  direction,
}: {
  departures: LiveStopEvent[];
  routeById: Map<string, RouteInfo>;
  direction: (e: LiveStopEvent) => string | undefined;
}) {
  return (
    <div className="card px-4 py-2">
      <p className="pb-1 text-xs text-ink-500 dark:text-ink-400">Scheduled times · live times appear on the day</p>
      <ul className="divide-y divide-ink-100 dark:divide-ink-800">
        {departures.map((d) => {
          const r = routeById.get(d.routeId);
          const dir = direction(d);
          return (
            <li key={`${d.tripId}:${d.serviceDay}:${d.stopIndex}`} className="flex items-center gap-3 py-2">
              <span className="w-[4.75rem] shrink-0 text-right font-semibold tabular-nums">{formatClock(d.at)}</span>
              {r && <RouteChip route={r} size="sm" />}
              {dir && <span className="truncate text-sm text-ink-500 dark:text-ink-400">{dir}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
