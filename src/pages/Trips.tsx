// Saved trips (Phase 8): one card per trip with its next bus (live when
// available) and an alert dot; a ⋯ menu to reorder, edit or delete (with undo).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, Bookmark, ChevronDown, Map as MapIcon, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import type { SavedTrip } from '@/types';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { UndoToast } from '@/components/ui/UndoToast';
import { DataAge } from '@/components/realtime/DataAge';
import { TripSummary } from '@/components/trip/TripSummary';
import { NextBusCard } from '@/components/trip/NextBusCard';
import { RideMap, type RideLeg } from '@/components/trip/RideMap';
import type { RouteFile, RouteInfo, StopInfo } from '@/data/types';
import type { StopChoice } from '@/types';
import { useRoutes, useStops } from '@/data/hooks';
import { deleteSavedTrip, moveSavedTrip, restoreSavedTrip, useSavedTrips } from '@/db/repo';
import { track } from '@/lib/analytics';
import { cardBus, useTripBoards } from '@/hooks/useTripBoards';

type Deleted = { id: string; name: string };

export function Trips() {
  const trips = useSavedTrips();
  const { data: routes } = useRoutes();
  const { data: stops } = useStops();
  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);
  const { boards, rt, now, ctx } = useTripBoards(trips);
  const files = useMemo(() => (ctx ? [...ctx.routes.values()] : undefined), [ctx]);
  const mock = !!(rt.data?.meta.vehicles && 'mock' in rt.data.meta.vehicles && rt.data.meta.vehicles.mock);

  // A trip deleted here, or on its detail page (passed in navigation state).
  const location = useLocation();
  const navigate = useNavigate();
  const [deleted, setDeleted] = useState<Deleted | undefined>((location.state as { deleted?: Deleted } | null)?.deleted);
  useEffect(() => {
    // Don't offer the undo again on refresh / Back.
    if (location.state) navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);
  const dismiss = useCallback(() => setDeleted(undefined), []);

  const remove = async (t: SavedTrip) => {
    await deleteSavedTrip(t.id);
    void track('trip_deleted');
    setDeleted({ id: t.id, name: t.name });
  };

  const newTrip = (
    <Link to="/trips/new" className="btn-primary">
      <Plus size={16} /> Create trip
    </Link>
  );

  return (
    <div className="space-y-4">
      <PageHeader title="Saved trips" actions={trips && trips.length > 0 ? newTrip : undefined} />
      {trips === undefined ? null : trips.length === 0 ? (
        <EmptyState
          icon={Bookmark}
          title="No saved trips yet"
          description="Create a trip to see your next bus at a glance."
          action={newTrip}
        />
      ) : (
        <>
          <DataAge status={rt.status} ageSec={rt.ageSec} mock={mock} />
          <ul className="space-y-3">
            {trips.map((t, i) => {
              const b = boards?.get(t.id);
              const { option: next, alightName, detail } = cardBus(t, b?.board, (id) => stopById.get(id)?.name);
              return (
                <li key={t.id} className="card relative">
                  <Link to={`/trips/${t.id}`} className="block rounded-2xl p-4 pr-14 hover:bg-ink-50 dark:hover:bg-ink-800/50">
                    <span className="mb-1.5 flex items-center gap-2 font-semibold">
                      {t.name}
                      {!!b?.alertCount && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
                          title={`${b.alertCount} alert${b.alertCount === 1 ? '' : 's'}`}
                          aria-label={`${b.alertCount} alert${b.alertCount === 1 ? '' : 's'}`}
                        />
                      )}
                    </span>
                    <TripSummary trip={t} routeById={routeById} stopById={stopById} compact />
                    <div className="mt-3 border-t border-ink-100 pt-3 dark:border-ink-800">
                      {b ? (
                        <NextBusCard
                          compact
                          option={next}
                          route={next ? routeById.get(next.routeId) : undefined}
                          now={now}
                          alightName={alightName}
                          detail={detail}
                          empty="No buses found in the timetable."
                        />
                      ) : (
                        <p className="text-sm text-ink-500">Loading…</p>
                      )}
                    </div>
                  </Link>
                  <RouteMapToggle trip={t} files={files} routeById={routeById} stopById={stopById} />
                  <TripMenu
                    trip={t}
                    first={i === 0}
                    last={i === trips.length - 1}
                    onDelete={() => void remove(t)}
                  />
                </li>
              );
            })}
          </ul>
        </>
      )}
      {deleted && (
        <UndoToast
          key={deleted.id}
          message={`Deleted “${deleted.name}”`}
          onUndo={() => {
            void restoreSavedTrip(deleted.id);
            setDeleted(undefined);
          }}
          onDismiss={dismiss}
        />
      )}
    </div>
  );
}

const stopOf = (c: StopChoice) => (c.kind === 'stop' ? c.stopId : c.fromStopId);

/**
 * "Show route map" under a trip card: the path each bus takes between your
 * stops (A/B, C/D…), no live buses. Folded by default so cards stay small.
 */
function RouteMapToggle({
  trip,
  files,
  routeById,
  stopById,
}: {
  trip: SavedTrip;
  files?: readonly RouteFile[];
  routeById: ReadonlyMap<string, RouteInfo>;
  stopById: ReadonlyMap<string, StopInfo>;
}) {
  const [open, setOpen] = useState(false);
  const legs: RideLeg[] = trip.legs.map((l) => ({ routeIds: l.routeIds, board: stopOf(l.board), alight: stopOf(l.alight) }));
  return (
    <div className="border-t border-ink-100 dark:border-ink-800">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-ink-600 hover:bg-ink-50 dark:text-ink-300 dark:hover:bg-ink-800/50"
      >
        <MapIcon size={16} aria-hidden />
        <span className="flex-1 text-left">{open ? 'Hide route map' : 'Show route map'}</span>
        <ChevronDown size={16} className={`transition ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div className="px-4 pb-4">
          {files ? (
            <RideMap legs={legs} files={files} routeById={routeById} stopById={stopById} label={`Map of ${trip.name}`} />
          ) : (
            <p className="text-sm text-ink-500">Loading…</p>
          )}
        </div>
      )}
    </div>
  );
}

/** ⋯ menu: Move up / Move down / Edit / Delete. */
function TripMenu({ trip, first, last, onDelete }: { trip: SavedTrip; first: boolean; last: boolean; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const item = 'flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-ink-50 disabled:opacity-40 dark:hover:bg-ink-800';
  const run = (f: () => void) => () => {
    setOpen(false);
    f();
  };
  return (
    <div ref={ref} className="absolute right-2 top-2">
      <button
        type="button"
        aria-label={`Options for ${trip.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-11 w-11 items-center justify-center rounded-full text-ink-500 hover:bg-ink-100 dark:hover:bg-ink-800"
      >
        <MoreHorizontal size={20} />
      </button>
      {open && (
        <div role="menu" className="card absolute right-0 z-20 mt-1 w-44 overflow-hidden py-1 shadow-lg">
          <button role="menuitem" type="button" className={item} disabled={first} onClick={run(() => void moveSavedTrip(trip.id, -1))}>
            <ArrowUp size={16} /> Move up
          </button>
          <button role="menuitem" type="button" className={item} disabled={last} onClick={run(() => void moveSavedTrip(trip.id, 1))}>
            <ArrowDown size={16} /> Move down
          </button>
          <Link role="menuitem" to={`/trips/${trip.id}/edit`} className={item}>
            <Pencil size={16} /> Edit
          </Link>
          <button role="menuitem" type="button" className={`${item} text-red-600 dark:text-red-400`} onClick={run(onDelete)}>
            <Trash2 size={16} /> Delete
          </button>
        </div>
      )}
    </div>
  );
}
