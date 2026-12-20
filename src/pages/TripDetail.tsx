// Trip detail (Phase 8): the next bus to my stop, the ones after it, alerts,
// a map of my ride with the buses on their way, a trip switcher, and quick
// edits (When, Edit, Delete with undo).

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Bus, ChevronDown, List, Map as MapIcon, Pencil, Trash2 } from 'lucide-react';
import { BackLink } from '@/components/ui/BackLink';
import { EmptyState } from '@/components/ui/EmptyState';
import { RouteChip } from '@/components/ui/RouteChip';
import { AlertBanner } from '@/components/realtime/AlertBanner';
import { ArrivalRow } from '@/components/realtime/ArrivalRow';
import { DataAge } from '@/components/realtime/DataAge';
import { TransitMap } from '@/components/map';
import { NextBusCard } from '@/components/trip/NextBusCard';
import { DepartureSheet } from '@/components/trip/DepartureSheet';
import { LinearTripView } from '@/components/linear/LinearTripView';
import { useRoutes, useSchedule, useStops } from '@/data/hooks';
import { deleteSavedTrip, updateSavedTrip, updateSettings, useSavedTrip, useSavedTrips } from '@/db/repo';
import { useNow, useRealtime } from '@/hooks/useRealtime';
import { TriplessNote } from '@/components/realtime/LiveBusNote';
import { track, trackRoutes } from '@/lib/analytics';
import {
  approachingVehicles,
  findPattern,
  LINEAR_BEFORE,
  linearBeforeFor,
  linearBuses,
  linearLine,
  shortHeadsign,
  tripAlerts,
  tripBoard,
  tripStopIds,
  triplessNear,
  usable,
  type LiveTripOption,
} from '@/lib/realtime';
import {
  boundsOf,
  extendBounds,
  legSegments,
  muted,
  routeLines,
  tripPins,
  vehicleMarkers,
  type Bounds,
  type LngLat,
} from '@/lib/map';
import { formatDays, formatDistance, shortStopName, tripWalks } from '@/lib/trip';
import { JourneyLine, JourneySteps } from '@/components/trip/JourneySteps';
import { formatClock, formatDay, formatHhmm } from '@/lib/format';

const NO_ROUTES: readonly string[] = [];

export function TripDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const trip = useSavedTrip(id);
  const trips = useSavedTrips();
  const [editingWhen, setEditingWhen] = useState(false);

  const { data: routes } = useRoutes();
  const { data: stops } = useStops();
  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);

  const leg = trip?.legs[0];
  const multi = (trip?.legs.length ?? 0) > 1;
  // Every bus's routes (multi-step trips have several legs).
  const routeKey = trip ? trip.legs.map((l) => l.routeIds.join(',')).join('|') : '';
  const routeIds = useMemo(
    () => (trip ? [...new Set(trip.legs.flatMap((l) => l.routeIds))] : NO_ROUTES),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [routeKey],
  );
  const { data: ctx } = useSchedule(trip ? routeIds : null);
  const rt = useRealtime(trip ? routeIds : null);
  const now = useNow(rt.clockOffsetMs, 15_000);
  const mock = !!(rt.data?.meta.vehicles && 'mock' in rt.data.meta.vehicles && rt.data.meta.vehicles.mock);

  // Remember the last trip opened (Home shows its next bus).
  useEffect(() => {
    if (trip) void updateSettings({ lastOpenedTripId: trip.id });
  }, [trip]);

  // Anonymous counters: a trip opened, and the routes it uses (once per
  // opening, not on every edit of the trip).
  const countedTrip = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!trip || countedTrip.current === trip.id) return;
    countedTrip.current = trip.id;
    void track('trip_viewed');
    void trackRoutes('trip_route_viewed', trip.legs.flatMap((l) => l.routeIds));
  }, [trip]);

  const walks = useMemo(() => (trip ? tripWalks(trip, stopById) : []), [trip, stopById]);
  const board = useMemo(
    () => (ctx && trip ? tripBoard(ctx, rt.index, trip, now, { walks }) : undefined),
    [ctx, trip, rt.index, now, walks],
  );
  const alerts = useMemo(
    () => (rt.index && trip ? tripAlerts(rt.index.data.alerts, trip, board, now) : []),
    [rt.index, trip, board, now],
  );
  const { board: boardStop, alight: alightStop } = trip ? tripStopIds(trip) : {};

  // Map: my stretch of each route, bold; the rest of the routes faded.
  const files = useMemo(() => (ctx ? routeIds.map((r) => ctx.routes.get(r)).filter((f) => !!f) : []), [ctx, routeIds]);
  const segments = useMemo(() => {
    if (!trip?.legs.length) return undefined;
    const parts = trip.legs.map((l) =>
      legSegments(
        files.filter((f) => l.routeIds.includes(f.routeId)),
        l,
        routeById,
      ),
    );
    return { ...parts[0], features: parts.flatMap((p) => p.features) };
  }, [files, trip, routeById]);
  const lines = useMemo(
    () => (segments ? { ...segments, features: [...muted(routeLines(files, routeById)).features, ...segments.features] } : undefined),
    [segments, files, routeById],
  );
  // Lettered pins for every bus: A/B, then C/D, E/F (a same-stop change is "B·C").
  const pins = useMemo(() => (trip ? tripPins(trip.legs, stopById) : undefined), [trip, stopById]);
  const coming = useMemo(() => (board ? approachingVehicles(board) : []), [board]);
  const vehicles = useMemo(() => vehicleMarkers(ctx, coming, routeById), [ctx, coming, routeById]);

  // Frame my ride plus the buses on their way, once per visit (no jumping while you pan).
  const [fit, setFit] = useState<{ id: string; bounds: Bounds | null; withBuses: boolean }>();
  useEffect(() => {
    // Wait for real segments: while the schedule loads there's briefly nothing
    // to frame, and the choice below is made only once.
    if (!segments?.features.length) return;
    // Decided already, unless that was before any bus was known: then re-frame
    // once when buses first appear (live data can arrive after the schedule).
    if (fit?.id === id && (fit.withBuses || !vehicles.length)) return;
    if (rt.status === 'loading' || (usable(rt.status) && !board)) return;
    // Where the buses are drawn (snapped to the line), not their raw GPS.
    const pts: LngLat[] = vehicles.map((v) => [v.lon, v.lat]);
    setFit({ id, bounds: extendBounds(boundsOf(segments), pts), withBuses: pts.length > 0 });
  }, [segments, fit, id, rt.status, board, vehicles]);
  const bounds = fit?.id === id ? fit.bounds : segments ? boundsOf(segments) : null;
  // Trip-less buses near the ride, drawn as "*" (not counted as yours).
  const rideBox = useMemo(() => (segments ? boundsOf(segments) : null), [segments]);
  const tripless = useMemo(() => triplessNear(rt.index?.vehicles ?? [], rideBox, 1000), [rt.index, rideBox]);
  const mapBuses = useMemo(() => [...vehicles, ...vehicleMarkers(ctx, tripless, routeById)], [vehicles, ctx, tripless, routeById]);

  // Linear view: the same approaching buses, on a straight line of stops. It
  // reaches back far enough for the nearest bus, chosen once per visit (re-chosen
  // once if no bus was known yet), so the bus moves down a steady line.
  const [reach, setReach] = useState<{ id: string; before: number; withBuses: boolean }>();
  useEffect(() => {
    if (!ctx || !leg || !board || !segments?.features.length || rt.status === 'loading') return;
    if (reach?.id === id && (reach.withBuses || !coming.length)) return;
    setReach({ id, before: linearBeforeFor(ctx, leg, board), withBuses: coming.length > 0 });
  }, [ctx, leg, board, segments, rt.status, reach, id, coming]);
  const before = reach?.id === id ? reach.before : LINEAR_BEFORE;
  const line = useMemo(() => (ctx && leg ? linearLine(ctx, leg, before) : null), [ctx, leg, before]);
  const lineBuses = useMemo(() => (ctx && line && board ? linearBuses(ctx, line, board) : []), [ctx, line, board]);
  // Later buses' lines (multi-step trips), with the connecting buses on them.
  const laterLines = useMemo(() => {
    if (!ctx || !trip || !board?.legBoards) return [];
    return trip.legs.slice(1).map((l, i) => {
      const ln = linearLine(ctx, l, LINEAR_BEFORE);
      const lb = board.legBoards![i];
      return { line: ln, buses: ln && lb ? linearBuses(ctx, ln, lb) : [], board: lb };
    });
  }, [ctx, trip, board]);

  if (trip === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  if (trip === null) {
    return (
      <div>
        <BackLink fallback="/trips" label="Trips" />
        <EmptyState icon={AlertTriangle} title="Trip not found" description="It may have been deleted." />
      </div>
    );
  }

  const stopName = (sid?: string) => (sid ? (stopById.get(sid)?.name ?? sid) : '');
  const whenLabel =
    trip.departure.kind === 'now' ? 'Now' : `${formatHhmm(trip.departure.time)} · ${formatDays(trip.departure.days)}`;
  const busNear = (o: LiveTripOption) => {
    if (!ctx || !o.progress || o.progress.atStop) return undefined;
    const p = findPattern(ctx, o.routeId, o.patternId);
    const s = p && stopById.get(p.stopIds[o.progress.prevIndex]);
    return s ? `Bus near ${s.name}` : undefined;
  };
  const direction = (o: LiveTripOption) => {
    const r = routeById.get(o.routeId);
    return r ? shortHeadsign(o.headsign, r.long) : o.headsign;
  };
  const others = board ? board.upcoming.filter((o) => o !== board.next) : [];
  // Multi-step trips: the bus to catch is the first bus of the next journey you can complete.
  const first = multi ? (board?.nextJourney?.legs[0] ?? board?.next) : board?.next;
  const laterJourneys = (board?.journeys ?? []).filter(
    (j) => j.complete && j !== board?.nextJourney && j.legs[0].board.prediction.at > (first?.board.prediction.at ?? 0),
  );

  const remove = async () => {
    await deleteSavedTrip(trip.id);
    void track('trip_deleted');
    navigate('/trips', { replace: true, state: { deleted: { id: trip.id, name: trip.name } } });
  };

  return (
    <div className="space-y-5">
      <div>
        <BackLink fallback="/trips" label="Trips" />
        {trips && trips.length > 1 && (
          <nav className="-mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 pb-1" aria-label="Your trips">
            {trips.map((t) => (
              <Link
                key={t.id}
                to={`/trips/${t.id}`}
                replace
                aria-current={t.id === trip.id ? 'page' : undefined}
                className={`chip shrink-0 whitespace-nowrap ${t.id === trip.id ? 'chip-active' : ''}`}
              >
                {t.name}
              </Link>
            ))}
          </nav>
        )}
        <h1 className="text-xl font-semibold leading-tight tracking-tight">{trip.name}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-ink-600 dark:text-ink-400">
          {trip.legs.map((l, k) => (
            <span key={k} className="flex items-center gap-1.5">
              {k > 0 && <span className="text-ink-500 dark:text-ink-400" aria-label="then">›</span>}
              {l.routeIds.map((r, i) => {
                const route = routeById.get(r);
                return (
                  <span key={r} className="flex items-center gap-1.5">
                    {i > 0 && <span className="text-xs text-ink-500 dark:text-ink-400">or</span>}
                    {route && <RouteChip route={route} size="sm" />}
                  </span>
                );
              })}
            </span>
          ))}
          <span className="ml-1 min-w-0">
            {shortStopName(stopName(boardStop))}
            <ArrowRight size={13} className="mx-1 inline text-ink-400" aria-label="to" />
            {shortStopName(stopName(alightStop))}
          </span>
        </p>
        <button
          type="button"
          onClick={() => setEditingWhen((v) => !v)}
          aria-expanded={editingWhen}
          className="chip mt-2"
        >
          When: {whenLabel} <ChevronDown size={14} className={editingWhen ? 'rotate-180' : ''} />
        </button>
      </div>

      {editingWhen && <DepartureSheet trip={trip} onClose={() => setEditingWhen(false)} />}

      <DataAge status={rt.status} ageSec={rt.ageSec} mock={mock} />
      <AlertBanner alerts={alerts} />

      <section className="card p-4">
        <h2 className="label mb-3">
          {board && !board.live
            ? `${formatDay(board.anchor.at, now)} around ${formatClock(board.anchor.at)} · timetable`
            : `Next bus at ${shortStopName(stopName(boardStop))}`}
        </h2>
        {!board ? (
          <p className="text-sm text-ink-500">Loading…</p>
        ) : (
          <>
            <NextBusCard
              option={first}
              route={first ? routeById.get(first.routeId) : undefined}
              now={now}
              alightName={multi ? undefined : shortStopName(stopName(alightStop))}
              detail={first ? busNear(first) : undefined}
              empty="No buses found for this trip in the timetable."
            />
            {multi && board.nextJourney && (
              <div className="mt-3 border-t border-ink-100 pt-1 dark:border-ink-800">
                <JourneySteps journey={board.nextJourney} routeById={routeById} stopById={stopById} />
              </div>
            )}
            {multi && first && !board.nextJourney && (
              <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">
                No connecting bus found for this one in the timetable.
              </p>
            )}
          </>
        )}
        {board && !board.live && (
          <p className="mt-3 text-xs text-ink-500 dark:text-ink-400">
            Your set time isn’t today, so these are scheduled times. Live times appear on the day.
          </p>
        )}
      </section>

      {multi && laterJourneys.length > 0 && (
        <section>
          <h2 className="label mb-1">Then</h2>
          <ul className="card divide-y divide-ink-100 px-4 dark:divide-ink-800">
            {laterJourneys.map((j) => (
              <li key={`${j.legs[0].tripId}:${j.legs[0].serviceDay}`} className="py-3">
                <JourneyLine journey={j} routeById={routeById} />
                <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
                  <span className="font-medium text-ink-700 dark:text-ink-300">
                    Arrive {formatClock(j.arriveAt!)}
                  </span>
                  {' · '}
                  {j.transfers
                    .map((t) =>
                      t.walk.meters === 0
                        ? `change at the same stop, wait ${t.waitMin} min`
                        : `walk ${formatDistance(t.walk.meters)} (${t.walk.minutes} min), wait ${t.waitMin} min`,
                    )
                    .join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!multi && board && (board.earlier.length > 0 || others.length > 0) && (
        <section>
          <h2 className="label mb-1">Then</h2>
          <div className="card divide-y divide-ink-100 px-4 dark:divide-ink-800">
            {board.earlier.map((o) => (
              <div key={`${o.tripId}:${o.serviceDay}`} className="opacity-60">
                <ArrivalRow
                  route={routeById.get(o.routeId)}
                  prediction={o.board.prediction}
                  now={now}
                  detail={`Before your time · arrives ${formatClock(o.alight.prediction.at)}`}
                />
              </div>
            ))}
            {others.map((o) => (
              <ArrivalRow
                key={`${o.tripId}:${o.serviceDay}`}
                route={routeById.get(o.routeId)}
                prediction={o.board.prediction}
                now={now}
                detail={[
                  `arrives ${formatClock(o.alight.prediction.at)}`,
                  new Set(board.upcoming.map((x) => x.headsign)).size > 1 ? direction(o) : undefined,
                  busNear(o),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              />
            ))}
          </div>
        </section>
      )}

      <div>
        <div className="mb-2 grid w-48 grid-cols-2 gap-1 rounded-xl bg-ink-100 p-1 dark:bg-ink-900" role="tablist" aria-label="View">
          {(
            [
              ['map', 'Map', MapIcon],
              ['linear', 'Line', List],
            ] as const
          ).map(([v, label, Icon]) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={trip.defaultView === v}
              onClick={() => {
                if (trip.defaultView === v) return;
                void updateSavedTrip(trip.id, { defaultView: v });
                void track(v === 'linear' ? 'view_linear' : 'view_map');
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-sm transition ${
                trip.defaultView === v ? 'bg-white font-semibold shadow-sm dark:bg-ink-800' : 'text-ink-500 dark:text-ink-400'
              }`}
            >
              <Icon size={15} /> {label}
            </button>
          ))}
        </div>
        {trip.defaultView === 'linear' ? (
          line ? (
            <div className="space-y-3">
            <LinearTripView
              line={line}
              buses={lineBuses}
              cancelled={board ? board.upcoming.filter((o) => o.board.prediction.kind === 'canceled') : []}
              stopById={stopById}
              routeById={routeById}
              now={now}
              stale={rt.status === 'stale'}
              boardSkipped={board?.upcoming[0]?.board.prediction.kind === 'skipped'}
              alightSkipped={board?.next?.alight.prediction.kind === 'skipped'}
            />
            {laterLines.map(({ line: ln, buses, board: lb }, i) => {
              const t = board?.nextJourney?.transfers[i];
              return (
                <div key={i} className="space-y-3">
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-dashed border-ink-300 px-3 py-2 text-sm text-ink-600 dark:border-ink-700 dark:text-ink-400">
                    <span className="font-semibold text-ink-900 dark:text-ink-50">Change to bus {i + 2}</span>
                    {t && (
                      <>
                        <span>
                          {t.walk.meters === 0
                            ? 'Same stop'
                            : `Walk ${formatDistance(t.walk.meters)} (${t.walk.minutes} min)`}
                        </span>
                        <span>Wait {t.waitMin} min</span>
                      </>
                    )}
                  </p>
                  {ln ? (
                    <LinearTripView
                      line={ln}
                      buses={buses}
                      cancelled={lb ? lb.upcoming.filter((o) => o.board.prediction.kind === 'canceled') : []}
                      stopById={stopById}
                      routeById={routeById}
                      now={now}
                      stale={rt.status === 'stale'}
                      boardSkipped={false}
                      alightSkipped={lb?.next?.alight.prediction.kind === 'skipped'}
                    />
                  ) : (
                    <p className="card p-4 text-sm text-ink-500">No route makes this part of the trip any more.</p>
                  )}
                </div>
              );
            })}
            </div>
          ) : (
            <p className="card p-4 text-sm text-ink-500">{ctx ? 'No route makes this trip any more.' : 'Loading…'}</p>
          )
        ) : (
          <TransitMap
            className="h-60 w-full overflow-hidden rounded-2xl md:h-96"
            label={`Map of ${trip.name}`}
            lines={lines}
            pins={pins}
            vehicles={mapBuses}
            vehiclesStale={rt.status === 'stale'}
            fitBounds={bounds}
            showLocate
            cooperativeGestures
          />
        )}
        <p className="mt-2 flex items-center gap-1.5 text-sm text-ink-600 dark:text-ink-400" role="status">
          <Bus size={14} aria-hidden className="shrink-0" />
          {!usable(rt.status)
            ? rt.status === 'loading'
              ? 'Finding live buses…'
              : 'Live bus positions unavailable'
            : !board?.live
              ? 'Live buses show on the day of the trip'
              : coming.length
                ? `${coming.length} tracked bus${coming.length === 1 ? '' : 'es'} on the way to ${shortStopName(stopName(boardStop))}`
                : `No tracked buses on the way to ${shortStopName(stopName(boardStop))} yet`}
        </p>
        {tripless.length > 0 && <TriplessNote count={tripless.length} />}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Link to={`/trips/${trip.id}/edit`} className="btn-secondary">
          <Pencil size={16} /> Edit trip
        </Link>
        <button type="button" className="btn-secondary text-red-600 dark:text-red-400" onClick={() => void remove()}>
          <Trash2 size={16} /> Delete
        </button>
      </div>
    </div>
  );
}
