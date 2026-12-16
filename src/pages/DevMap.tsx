// Developer page (Phase 5): the map foundation. Not linked from the nav; open
// /dev/map?route=5-NAN (several: ?route=5-NAN,15-NAN). Tap a stop to set the
// board pin, tap another to set the alight pin.

import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTheme, type ThemePref } from '@/app/theme';
import { TransitMap } from '@/components/map';
import { PageHeader } from '@/components/ui/PageHeader';
import { RouteChip } from '@/components/ui/RouteChip';
import { DataAge } from '@/components/realtime/DataAge';
import { useRoutes, useSchedule, useStops } from '@/data/hooks';
import { useRealtime } from '@/hooks/useRealtime';
import { boundsOf, routeLines, routeStops, stopPins, vehicleMarkers } from '@/lib/map';
import type { PinKind } from '@/lib/map';

const DEFAULT_ROUTE = '5-NAN';

export function DevMap() {
  const [params, setParams] = useSearchParams();
  const routeIds = useMemo(
    () => (params.get('route') ?? DEFAULT_ROUTE).split(',').filter(Boolean),
    [params],
  );
  const { pref, setPref } = useTheme();
  const [pins, setPins] = useState<Partial<Record<PinKind, string>>>({});
  const [picked, setPicked] = useState<string>();

  const { data: routes } = useRoutes();
  const { data: stops } = useStops();
  const { data: ctx } = useSchedule(routeIds);
  const rt = useRealtime(routeIds);
  const mock = !!(rt.data?.meta.vehicles && 'mock' in rt.data.meta.vehicles && rt.data.meta.vehicles.mock);

  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);
  const files = useMemo(() => (ctx ? routeIds.map((id) => ctx.routes.get(id)).filter((f) => !!f) : []), [ctx, routeIds]);

  const lines = useMemo(() => routeLines(files, routeById), [files, routeById]);
  const stopFc = useMemo(() => routeStops(files, stopById, routeById), [files, stopById, routeById]);
  const pinFc = useMemo(() => stopPins(pins, stopById), [pins, stopById]);
  const bounds = useMemo(() => boundsOf(lines), [lines]);
  const vehicles = useMemo(
    () => vehicleMarkers(ctx, rt.index?.vehicles ?? [], routeById),
    [ctx, rt.index, routeById],
  );

  const onStopClick = (stopId: string) =>
    setPins((p) => (!p.board || p.alight ? { board: stopId } : { ...p, alight: stopId }));

  const toggleRoute = (id: string) => {
    const next = routeIds.includes(id) ? routeIds.filter((r) => r !== id) : [...routeIds, id];
    setParams(next.length ? { route: next.join(',') } : {});
    setPins({});
  };

  const pickedBus = vehicles.find((v) => v.id === picked);
  const live = vehicles.filter((v) => v.tripKnown).length;

  return (
    <div className="space-y-4">
      <PageHeader title="Map (dev)" subtitle="Phase 5 check: shapes, stops, live buses, pins" />

      <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0">
        {routes?.map((r) => (
          <button
            key={r.id}
            onClick={() => toggleRoute(r.id)}
            className={`rounded-lg transition ${routeIds.includes(r.id) ? 'ring-2 ring-accent ring-offset-2 dark:ring-offset-ink-950' : 'opacity-50'}`}
            aria-pressed={routeIds.includes(r.id)}
          >
            <RouteChip route={r} size="sm" />
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(['light', 'dark', 'system'] as ThemePref[]).map((t) => (
          <button key={t} className={`chip ${pref === t ? 'chip-active' : ''}`} onClick={() => setPref(t)}>
            {t}
          </button>
        ))}
        <span className="ml-auto">
          <DataAge status={rt.status} ageSec={rt.ageSec} mock={mock} />
        </span>
      </div>

      <TransitMap
        className="h-[65vh] min-h-[320px] w-full overflow-hidden rounded-2xl"
        label={`Map of route ${routeIds.join(', ')}`}
        lines={lines}
        stops={stopFc}
        pins={pinFc}
        vehicles={vehicles}
        vehiclesStale={rt.status === 'stale'}
        fitBounds={bounds}
        showLocate
        onStopClick={onStopClick}
        onVehicleClick={setPicked}
      />

      <div className="card space-y-1 p-4 text-sm">
        <p>
          {lines.features.length} shapes · {stopFc.features.length} stops (
          {stopFc.features.filter((f) => f.properties.timepoint).length} timed) · {vehicles.length} buses ({live}{' '}
          matched to a trip)
        </p>
        <p className="text-ink-500 dark:text-ink-400">
          Board: {pins.board ? stopById.get(pins.board)?.name : '— tap a stop'} · Alight:{' '}
          {pins.alight ? stopById.get(pins.alight)?.name : pins.board ? '— tap another stop' : '—'}
        </p>
        {pickedBus && (
          <p className="text-ink-500 dark:text-ink-400">
            Bus {pickedBus.id}: route {pickedBus.label || '?'} ·{' '}
            {pickedBus.tripKnown ? (pickedBus.track ? 'on route line' : 'off route (raw GPS)') : 'live bus, trip unknown'}
            {pickedBus.bearing !== undefined && ` · heading ${Math.round(pickedBus.bearing)}°`}
          </p>
        )}
      </div>
    </div>
  );
}
