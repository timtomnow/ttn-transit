// Developer page (Phase 4): next arrivals at a stop with live predictions,
// buses on its routes, and relevant alerts. Not linked from the nav; open
// /dev/realtime. The real screens (Explore, trip detail) reuse these pieces.

import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bus, Search } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { RouteChip } from '@/components/ui/RouteChip';
import { ArrivalRow } from '@/components/realtime/ArrivalRow';
import { AlertBanner } from '@/components/realtime/AlertBanner';
import { DataAge } from '@/components/realtime/DataAge';
import { useRoutes, useSchedule, useStops } from '@/data/hooks';
import { useNow, useRealtime } from '@/hooks/useRealtime';
import { departuresAt } from '@/lib/schedule';
import { alertsFor, isUpcoming, liveStopEvent, locateVehicle } from '@/lib/realtime';
import { formatClock } from '@/lib/format';

const DEFAULT_STOP = '110517'; // Bay B at Woodgrove Exch (routes 1, 9, 30)

export function DevRealtime() {
  const [params, setParams] = useSearchParams();
  const stopId = params.get('stop') ?? DEFAULT_STOP;
  const [query, setQuery] = useState('');

  const { data: stops } = useStops();
  const { data: routes } = useRoutes();
  const stop = stops?.find((s) => s.id === stopId);
  const routeIds = stop?.routes ?? null;

  const { data: ctx, error: schedError } = useSchedule(routeIds);
  const rt = useRealtime(routeIds);
  const now = useNow(rt.clockOffsetMs, 5000);
  const mock = !!(rt.data?.meta.vehicles && 'mock' in rt.data.meta.vehicles && rt.data.meta.vehicles.mock);

  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopName = useMemo(() => new Map(stops?.map((s) => [s.id, s.name])), [stops]);
  const minute = Math.floor(now / 15_000); // recompute at most every 15 s

  const arrivals = useMemo(() => {
    if (!ctx) return [];
    return departuresAt(ctx, stopId, { from: now - 30 * 60_000, limit: 40 })
      .map((e) => liveStopEvent(ctx, rt.index, e, now))
      .filter((e) => isUpcoming(e.prediction, now))
      .sort((a, b) => a.prediction.at - b.prediction.at)
      .slice(0, 10);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, rt.index, stopId, minute]);

  const vehicles = useMemo(() => {
    if (!ctx || !rt.index) return [];
    return rt.index.vehicles.map((v) => ({ v, loc: locateVehicle(ctx, v) }));
  }, [ctx, rt.index]);

  const alerts = useMemo(
    () =>
      rt.data
        ? alertsFor(
            rt.data.alerts,
            { routeIds: routeIds ?? [], stopIds: [stopId], tripIds: arrivals.map((a) => a.tripId) },
            now,
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rt.data, routeIds, stopId, arrivals, minute],
  );

  const matches =
    query.trim().length >= 2 && stops
      ? stops
          .filter((s) => s.routes.length && (s.name.toLowerCase().includes(query.toLowerCase()) || s.code.startsWith(query)))
          .slice(0, 8)
      : [];

  return (
    <div className="space-y-6">
      <PageHeader title="Live arrivals (dev)" subtitle="Phase 4 check: schedule + realtime merge" />

      <div className="relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
        <input
          className="input pl-9"
          placeholder="Find a stop by name or number"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {matches.length > 0 && (
          <ul className="card absolute z-10 mt-1 w-full divide-y divide-ink-100 dark:divide-ink-800">
            {matches.map((s) => (
              <li key={s.id}>
                <button
                  className="w-full px-3 py-2 text-left text-sm hover:bg-ink-50 dark:hover:bg-ink-800"
                  onClick={() => {
                    setParams({ stop: s.id });
                    setQuery('');
                  }}
                >
                  {s.name} <span className="text-ink-400">#{s.code}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {stop && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">
            {stop.name} <span className="text-sm font-normal text-ink-400">#{stop.code}</span>
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {stop.routes.map((id) => routeById.get(id) && <RouteChip key={id} route={routeById.get(id)!} size="sm" />)}
          </div>
          <DataAge status={rt.status} ageSec={rt.ageSec} mock={mock} />
          {mock && <p className="text-xs text-ink-500">Clock shifted to the sample snapshot: {formatClock(now)}</p>}
        </section>
      )}

      <AlertBanner alerts={alerts} />

      <section>
        <h3 className="label mb-1">Next buses</h3>
        {schedError && <p className="text-sm text-red-600">{schedError.message}</p>}
        <div className="card divide-y divide-ink-100 px-4 dark:divide-ink-800">
          {arrivals.length === 0 && <p className="py-4 text-sm text-ink-500">{ctx ? 'No upcoming buses.' : 'Loading…'}</p>}
          {arrivals.map((a) => (
            <ArrivalRow
              key={`${a.tripId}:${a.stopIndex}`}
              route={routeById.get(a.routeId)}
              headsign={a.headsign}
              prediction={a.prediction}
              now={now}
              detail={
                a.progress && !a.progress.atStop
                  ? `Bus near ${stopName.get(ctx!.routes.get(a.routeId)!.patterns.find((p) => p.id === a.patternId)!.stopIds[a.progress.prevIndex])}`
                  : undefined
              }
            />
          ))}
        </div>
      </section>

      <section>
        <h3 className="label mb-1">Buses on these routes ({vehicles.length})</h3>
        <ul className="card divide-y divide-ink-100 text-sm dark:divide-ink-800">
          {vehicles.length === 0 && <li className="px-4 py-3 text-ink-500">No live buses.</li>}
          {vehicles.map(({ v, loc }) => {
            const route = v.routeId ? routeById.get(v.routeId) : undefined;
            const p = loc?.pattern;
            const prog = loc?.progress;
            return (
              <li key={v.id} className="flex items-center gap-3 px-4 py-2">
                {route ? <RouteChip route={route} size="sm" /> : <Bus size={16} />}
                <span className="flex-1">
                  {p && prog
                    ? prog.atStop
                      ? `At ${stopName.get(p.stopIds[prog.prevIndex])}`
                      : `${stopName.get(p.stopIds[prog.prevIndex])} → ${stopName.get(p.stopIds[prog.nextIndex])} (${Math.round(prog.fraction * 100)}%)`
                    : 'Live bus, trip unknown'}
                </span>
                {prog?.offRouteM !== undefined && prog.offRouteM > 100 && (
                  <span className="text-xs text-amber-600">{prog.offRouteM} m off route</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
