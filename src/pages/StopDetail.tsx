// Stop detail (Phase 6): next arrivals across every route at this stop, its
// alerts, and a mini map with the buses heading its way.

import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Accessibility, AlertTriangle, Plus } from 'lucide-react';
import { BackLink } from '@/components/ui/BackLink';
import { EmptyState } from '@/components/ui/EmptyState';
import { RouteChip } from '@/components/ui/RouteChip';
import { AlertBanner } from '@/components/realtime/AlertBanner';
import { ArrivalRow } from '@/components/realtime/ArrivalRow';
import { DataAge } from '@/components/realtime/DataAge';
import { TransitMap } from '@/components/map';
import { useRoutes, useSchedule, useStops } from '@/data/hooks';
import { useNow, useRealtime } from '@/hooks/useRealtime';
import { departuresAt } from '@/lib/schedule';
import { alertsFor, findPattern, isTripCancellationAlert, isUpcoming, liveStopEvent } from '@/lib/realtime';
import { boundsAround, routeLines, stopPins, vehicleMarkers } from '@/lib/map';

const NO_ROUTES: readonly string[] = [];

export function StopDetail() {
  const { stopId = '' } = useParams();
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

  const arrivals = useMemo(() => {
    if (!ctx) return [];
    return departuresAt(ctx, stopId, { from: now - 30 * 60_000, limit: 40 })
      .map((e) => liveStopEvent(ctx, rt.index, e, now))
      .filter((e) => isUpcoming(e.prediction, now))
      .sort((a, b) => a.prediction.at - b.prediction.at)
      .slice(0, 12);
  }, [ctx, rt.index, stopId, now]);

  // Cancellation notices are left out: those buses already show as Canceled below.
  const alerts = useMemo(
    () =>
      rt.index
        ? alertsFor(rt.index.data.alerts, { routeIds, stopIds: [stopId], tripIds: arrivals.map((a) => a.tripId) }, now).filter(
            (a) => !isTripCancellationAlert(a),
          )
        : [],
    [rt.index, routeIds, stopId, arrivals, now],
  );

  const files = useMemo(() => (ctx ? routeIds.map((id) => ctx.routes.get(id)).filter((f) => !!f) : []), [ctx, routeIds]);
  const lines = useMemo(() => routeLines(files, routeById), [files, routeById]);
  const pins = useMemo(() => stopPins({ stop: stopId }, stopById), [stopId, stopById]);
  const vehicles = useMemo(() => vehicleMarkers(ctx, rt.index?.vehicles ?? [], routeById), [ctx, rt.index, routeById]);
  const bounds = useMemo(() => (stop ? boundsAround([stop.lon, stop.lat], 600) : null), [stop]);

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
        <div className="mt-3 flex flex-wrap gap-1.5">
          {routeIds.map((id) => {
            const r = routeById.get(id);
            return (
              r && (
                <Link key={id} to={`/explore/route/${encodeURIComponent(id)}`} aria-label={`Route ${r.short}: ${r.long}`}>
                  <RouteChip route={r} size="sm" />
                </Link>
              )
            );
          })}
        </div>
      </div>

      <DataAge status={rt.status} ageSec={rt.ageSec} mock={mock} />
      <AlertBanner alerts={alerts} />

      <section>
        <h2 className="label mb-1">Next buses</h2>
        {schedError && <p className="text-sm text-red-600">{schedError.message}</p>}
        <div className="card divide-y divide-ink-100 px-4 dark:divide-ink-800">
          {arrivals.length === 0 && (
            <p className="py-4 text-sm text-ink-500">
              {!routeIds.length ? 'No routes serve this stop.' : ctx ? 'No upcoming buses.' : 'Loading…'}
            </p>
          )}
          {arrivals.map((a) => {
            const p = ctx && a.progress && !a.progress.atStop ? findPattern(ctx, a.routeId, a.patternId) : undefined;
            const near = p && a.progress ? stopById.get(p.stopIds[a.progress.prevIndex])?.name : undefined;
            return (
              <ArrivalRow
                key={`${a.tripId}:${a.stopIndex}`}
                route={routeById.get(a.routeId)}
                headsign={a.headsign}
                prediction={a.prediction}
                now={now}
                detail={near ? `Bus near ${near}` : undefined}
              />
            );
          })}
        </div>
      </section>

      <TransitMap
        className="h-56 w-full overflow-hidden rounded-2xl md:h-80"
        label={`Map around ${stop.name}`}
        lines={lines}
        pins={pins}
        vehicles={vehicles}
        vehiclesStale={rt.status === 'stale'}
        fitBounds={bounds}
        showLocate
        cooperativeGestures
      />

      <Link to={`/trips/new?board=${encodeURIComponent(stop.id)}`} className="btn-secondary w-full">
        <Plus size={16} /> Create trip from this stop
      </Link>
    </div>
  );
}
