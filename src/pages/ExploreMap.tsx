// /explore/map: every route and every live bus on one big map. Messy zoomed
// out, but "show my location" or zooming in shows what's running nearby.
// Map options (live buses, route lines, which routes) live in the URL so they
// survive Back: ?buses=0, ?lines=0, ?hide=<route ids>. Phase 14: a search box
// (stops + places) zooms to what you pick and pins it: ?at=place:<id> or
// ?at=stop:<id>.

import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Bus, ChevronRight, MapPin, SlidersHorizontal, X } from 'lucide-react';
import type { RouteInfo } from '@/data/types';
import { BackLink } from '@/components/ui/BackLink';
import { Dialog } from '@/components/ui/Dialog';
import { RouteChip } from '@/components/ui/RouteChip';
import { DataAge } from '@/components/realtime/DataAge';
import { TransitMap } from '@/components/map';
import { usePlaces, useRoutes, useSchedule, useStops } from '@/data/hooks';
import { PlaceStopSearch, stopAsPlace } from '@/components/places/PlaceStopSearch';
import { useRealtime } from '@/hooks/useRealtime';
import { busesOnRoutes, describeBusPosition, isTripless, type RtStatus } from '@/lib/realtime';
import { TriplessNote } from '@/components/realtime/LiveBusNote';
import { boundsAround, boundsOf, latLonPoints, placePin, routeLines, routeStops, vehicleMarkers } from '@/lib/map';

const ALL_ROUTES: readonly string[] = []; // [] = every route

export function ExploreMap() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const showBuses = params.get('buses') !== '0';
  const showLines = params.get('lines') !== '0';
  const hideParam = params.get('hide') ?? '';
  const hidden = useMemo(() => new Set(hideParam.split(',').filter(Boolean)), [hideParam]);
  const at = params.get('at') ?? '';
  const setOption = (key: 'buses' | 'lines' | 'hide' | 'at', value: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value === null) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );
  const setHidden = (ids: Iterable<string>) => {
    const list = [...ids].sort();
    setOption('hide', list.length ? list.join(',') : null);
  };

  const [optionsOpen, setOptionsOpen] = useState(false);
  const [pickedBus, setPickedBus] = useState<string>();

  const { data: routes } = useRoutes();
  const { data: stops } = useStops();
  const { data: places } = usePlaces(at.startsWith('place:'));
  const allIds = useMemo(() => routes?.map((r) => r.id) ?? null, [routes]);
  const { data: ctx } = useSchedule(allIds);
  // Buses + alerts only: this map shows no arrival times.
  const rt = useRealtime(routes ? ALL_ROUTES : null, { feeds: 'positions' });
  const mock = !!(rt.data?.meta.vehicles && 'mock' in rt.data.meta.vehicles && rt.data.meta.vehicles.mock);

  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);
  const allFiles = useMemo(() => (ctx ? [...ctx.routes.values()] : []), [ctx]);
  const shownFiles = useMemo(() => allFiles.filter((f) => !hidden.has(f.routeId)), [allFiles, hidden]);
  // null = every route is shown (buses of unknown routes then show too).
  const shownSet = useMemo(
    () => (hidden.size ? new Set(shownFiles.map((f) => f.routeId)) : null),
    [hidden, shownFiles],
  );

  const lines = useMemo(
    () => (showLines ? routeLines(shownFiles, routeById) : undefined),
    [showLines, shownFiles, routeById],
  );
  const stopFc = useMemo(
    () => (showLines ? routeStops(shownFiles, stopById, routeById) : undefined),
    [showLines, shownFiles, stopById, routeById],
  );
  // The searched place or stop (?at=), shown with a pin.
  const focus = useMemo(() => {
    if (at.startsWith('place:')) return places?.find((p) => p.id === at.slice(6));
    const s = at.startsWith('stop:') ? stopById.get(at.slice(5)) : undefined;
    return s ? stopAsPlace(s) : undefined;
  }, [at, places, stopById]);
  const focusPin = useMemo(() => (focus ? placePin(focus.name, [...focus.points]) : undefined), [focus]);
  // Frame the searched place (a street: all of it; a point: ~500 m around it),
  // else the whole network once; options don't move the map.
  const bounds = useMemo(() => {
    if (focus) {
      if (focus.points.length > 1) return boundsOf(latLonPoints([...focus.points]));
      const [lat, lon] = focus.points[0];
      return boundsAround([lon, lat], 500);
    }
    return allFiles.length ? boundsOf(routeLines(allFiles, routeById)) : null;
  }, [focus, allFiles, routeById]);
  const shownBuses = useMemo(
    () => (showBuses && rt.index ? busesOnRoutes(rt.index.vehicles, shownSet) : []),
    [showBuses, rt.index, shownSet],
  );
  const vehicles = useMemo(() => vehicleMarkers(ctx, shownBuses, routeById), [ctx, shownBuses, routeById]);

  const bus = pickedBus ? shownBuses.find((v) => v.id === pickedBus) : undefined;
  const busRoute = bus?.routeId ? routeById.get(bus.routeId) : undefined;
  const changed = !showBuses || !showLines || hidden.size > 0;

  return (
    <div className="space-y-3">
      <div>
        <BackLink fallback="/explore" label="Routes" />
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">All buses</h1>
          <button className="btn-secondary relative" onClick={() => setOptionsOpen(true)}>
            <SlidersHorizontal size={16} /> Map options
            {changed && (
              <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-accent" aria-label="(changed)" />
            )}
          </button>
        </header>
      </div>

      {stops && (
        <PlaceStopSearch
          stops={stops}
          routeById={routeById}
          label="Search for a place, street or stop to zoom the map to it"
          stopsTitle="Go to a stop"
          placesTitle="Go to a place or street"
          onStop={(st) => setOption('at', `stop:${st.id}`)}
          onPlace={(p) => setOption('at', `place:${p.id}`)}
        />
      )}
      {focus && (
        <div className="flex items-center gap-2 text-sm">
          <MapPin size={14} className="shrink-0 text-accent" aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            Showing <strong>{focus.name}</strong>
            {focus.detail && <span className="text-ink-500 dark:text-ink-400"> · {focus.detail}</span>}
          </span>
          <button type="button" className="btn-ghost shrink-0 px-2 py-1 text-xs" onClick={() => setOption('at', null)}>
            <X size={14} aria-hidden /> Clear
          </button>
        </div>
      )}

      <DataAge status={rt.status} ageSec={rt.ageSec} mock={mock} />

      <TransitMap
        className="h-[calc(100dvh-21rem)] min-h-[18rem] w-full overflow-hidden rounded-2xl md:h-[calc(100dvh-16rem)]"
        label="Map of all routes and live buses"
        lines={lines}
        stops={stopFc}
        vehicles={vehicles}
        pins={focusPin}
        vehiclesStale={rt.status === 'stale'}
        fitBounds={bounds}
        showLocate
        onStopClick={(id) => id && navigate(`/explore/stop/${encodeURIComponent(id)}`)}
        onVehicleClick={setPickedBus}
      />

      {bus ? (
        <div className="card flex items-center gap-3 p-3 text-sm">
          {busRoute && <RouteChip route={busRoute} />}
          <span className="min-w-0 flex-1 text-ink-600 dark:text-ink-400">
            {describeBusPosition(ctx, bus, (id) => stopById.get(id)?.name)}
          </span>
          {busRoute && (
            <Link
              to={`/explore/route/${encodeURIComponent(busRoute.id)}`}
              className="flex shrink-0 items-center font-medium text-accent"
            >
              Route <ChevronRight size={16} />
            </Link>
          )}
        </div>
      ) : (
        <>
          <BusCount status={rt.status} count={shownBuses.filter((v) => !isTripless(v)).length} showBuses={showBuses} />
          {showBuses && shownBuses.some(isTripless) && <TriplessNote count={shownBuses.filter(isTripless).length} />}
        </>
      )}

      {optionsOpen && routes && (
        <MapOptions
          routes={routes}
          hidden={hidden}
          showBuses={showBuses}
          showLines={showLines}
          onBuses={(on) => setOption('buses', on ? null : '0')}
          onLines={(on) => setOption('lines', on ? null : '0')}
          onHidden={setHidden}
          onClose={() => setOptionsOpen(false)}
        />
      )}
    </div>
  );
}

/** One line under the map, so an empty map is never ambiguous. */
function BusCount({ status, count, showBuses }: { status: RtStatus; count: number; showBuses: boolean }) {
  const text = !showBuses
    ? 'Live buses are hidden (Map options)'
    : status === 'disabled' || status === 'offline'
      ? 'Live bus positions unavailable'
      : status === 'loading'
        ? 'Finding live buses…'
        : count === 0
          ? 'No buses on the shown routes are being tracked right now'
          : `${count} live bus${count === 1 ? '' : 'es'} shown · tap one to see where it is` +
            (status === 'stale' ? ' (positions delayed)' : '');
  return (
    <p className="flex items-center gap-1.5 text-sm text-ink-600 dark:text-ink-400" role="status">
      <Bus size={14} aria-hidden className="shrink-0" />
      {text}
    </p>
  );
}

function MapOptions({
  routes,
  hidden,
  showBuses,
  showLines,
  onBuses,
  onLines,
  onHidden,
  onClose,
}: {
  routes: readonly RouteInfo[];
  hidden: ReadonlySet<string>;
  showBuses: boolean;
  showLines: boolean;
  onBuses: (on: boolean) => void;
  onLines: (on: boolean) => void;
  onHidden: (ids: Iterable<string>) => void;
  onClose: () => void;
}) {
  const toggleRoute = (id: string, on: boolean) => {
    const next = new Set(hidden);
    if (on) next.delete(id);
    else next.add(id);
    onHidden(next);
  };
  const shownCount = routes.length - routes.filter((r) => hidden.has(r.id)).length;
  return (
    <Dialog title="Map options" onClose={onClose}>
      <div className="space-y-2">
        <Switch label="Live buses" checked={showBuses} onChange={onBuses} />
        <Switch label="Route lines and stops" checked={showLines} onChange={onLines} />
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="label">
            Routes ({shownCount} of {routes.length})
          </h3>
          <div className="flex gap-1">
            <button className="btn-ghost px-2 py-1 text-sm" onClick={() => onHidden([])}>
              All
            </button>
            <button className="btn-ghost px-2 py-1 text-sm" onClick={() => onHidden(routes.map((r) => r.id))}>
              None
            </button>
          </div>
        </div>
        <ul className="max-h-[40vh] divide-y divide-ink-100 overflow-y-auto rounded-xl border border-ink-100 dark:divide-ink-800 dark:border-ink-800">
          {routes.map((r) => (
            <li key={r.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-accent"
                  checked={!hidden.has(r.id)}
                  onChange={(e) => toggleRoute(r.id, e.target.checked)}
                />
                <RouteChip route={r} size="sm" />
                <span className="min-w-0 flex-1 truncate text-sm">{r.long}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      <button className="btn-primary w-full py-2.5" onClick={onClose}>
        Done
      </button>
    </Dialog>
  );
}

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 text-sm font-medium">
      <input type="checkbox" className="h-4 w-4 accent-accent" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
