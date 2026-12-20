// Trip by bus route: create / edit wizard (Phase 7): /trips/new/route and
// /trips/:id/edit/route (/trips/new with these params redirects here;
// /trips/:id/edit opens Trip by location).
// Routes → Stops → When → Preview. The draft lives in the URL, so a refresh or
// the phone's Back button never loses progress (each step is a history entry).

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ChevronLeft, ChevronRight, Footprints, LocateFixed, Navigation, Plus, Save, X } from 'lucide-react';
import { RouteChip } from '@/components/ui/RouteChip';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { StepBar } from '@/components/wizard/parts';
import { StepRoutes } from '@/components/wizard/StepRoutes';
import { StepStops } from '@/components/wizard/StepStops';
import { StepWhen } from '@/components/wizard/StepWhen';
import { StepPreview } from '@/components/wizard/StepPreview';
import { StopFinder } from '@/components/places/StopFinder';
import { useRoutes, useSchedule, useStops } from '@/data/hooks';
import type { RouteInfo as RouteInfoT, StopInfo as StopInfoT } from '@/data/types';
import { createSavedTrip, updateSavedTrip, useFavouriteRouteIds, useSavedTrip } from '@/db/repo';
import { useNow } from '@/hooks/useRealtime';
import { track } from '@/lib/analytics';
import {
  addLeg,
  applyDirections,
  autoTripName,
  boardableDirections,
  isDirectionSelected,
  routeDirections,
  toggleDirection,
  type RouteDirection,
  canAddLeg,
  checkDraft,
  formatDistance,
  MAX_LEGS,
  nearbyStops,
  removeLeg,
  shortStopName,
  transferFrom,
  walkBetween,
  draftFromParams,
  draftFromTrip,
  draftToParams,
  draftToTrip,
  pruneStops,
  WIZARD_STEPS,
  type TripDraft,
  type WizardStep,
} from '@/lib/trip';

export function TripWizard() {
  const { id } = useParams();
  const editing = id !== undefined;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const saved = useSavedTrip(id);
  const [saving, setSaving] = useState(false);
  // Step 1's "Start from a stop near you or a place" panel (Phase 14).
  const [finding, setFinding] = useState(false);

  // Anonymous counter: the wizard funnel (started → completed).
  useEffect(() => {
    if (!editing) void track('wizard_started');
  }, [editing]);

  const { data: routes } = useRoutes();
  const { data: stops } = useStops();
  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);

  // Editing: fill the URL from the saved trip once (unless a draft is already
  // there, e.g. after a refresh). A name that is just the automatic one stays
  // automatic, so it follows changes to routes or stops.
  useEffect(() => {
    if (!editing || !saved || params.has('routes') || !routes || !stops) return;
    const d = draftFromTrip(saved);
    const first = d.prev[0]?.board ?? d.board;
    const auto = autoTripName(
      d.routeIds,
      routeById,
      first ? stopById.get(first) : undefined,
      d.alight ? stopById.get(d.alight) : undefined,
      d.prev.map((l) => l.routeIds),
    );
    setParams(draftToParams({ ...d, name: d.name === auto ? undefined : d.name }, 'preview'), { replace: true });
  }, [editing, saved, params, setParams, routes, stops, routeById, stopById]);

  const { draft, step } = draftFromParams(params);
  const go = (d: TripDraft, s: WizardStep, replace = false) => setParams(draftToParams(d, s), { replace });
  // Changes within a step replace the history entry; moving between steps adds one.
  const update = (patch: Partial<TripDraft>) => go({ ...draft, ...patch }, step, true);

  const favourites = useFavouriteRouteIds();
  // Every bus's routes (earlier buses too), for the preview's connections.
  const allRouteIds = [...new Set([...draft.prev.flatMap((l) => l.routeIds), ...draft.routeIds])];
  const { data: ctx } = useSchedule(allRouteIds.length ? allRouteIds : null);
  const now = useNow(0, 30_000);

  // The selected routes, limited to the chosen direction where there is one
  // (later buses). Everything below (stops, checks, pruning) uses these.
  const files = useMemo(
    () => applyDirections(ctx ? draft.routeIds.map((r) => ctx.routes.get(r)).filter((f) => !!f) : [], draft.dirs),
    // routeIds/dirs as strings: they're rebuilt from the URL every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ctx, draft.routeIds.join(','), JSON.stringify(draft.dirs)],
  );
  const filesReady = files.length === draft.routeIds.length;
  const check = checkDraft(draft, files, stopById);
  const firstBoard = draft.prev[0]?.board ?? draft.board;
  const autoName = autoTripName(
    check.connecting.length ? check.connecting : draft.routeIds,
    routeById,
    firstBoard ? stopById.get(firstBoard) : undefined,
    draft.alight ? stopById.get(draft.alight) : undefined,
    draft.prev.map((l) => l.routeIds),
  );

  // Later buses: where you change, the stops within walking distance, and the routes there.
  const from = transferFrom(draft);
  const nearby = useMemo(() => (from && stops ? nearbyStops(from, stops) : undefined), [from, stops]);
  const nearRoutes = useMemo(() => {
    if (!nearby || !from) return undefined;
    const ids: string[] = [];
    for (const w of nearby) for (const r of stopById.get(w.toStopId)?.routes ?? []) if (!ids.includes(r)) ids.push(r);
    return { title: `Within 1 km of ${shortStopName(stopById.get(from)?.name ?? from)}`, routeIds: ids };
  }, [nearby, from, stopById]);
  // …and, for those routes, the directions you can catch within 1 km: a
  // two-way route is offered once per direction.
  const { data: nearCtx } = useSchedule(step === 'routes' && nearRoutes ? nearRoutes.routeIds : null);
  const nearDirections = useMemo(() => {
    if (!nearCtx || !nearby) return undefined;
    const within = new Set(nearby.map((w) => w.toStopId));
    const out = new Map<string, RouteDirection[]>();
    for (const f of nearCtx.routes.values()) {
      // One-way and loop routes stay a single row (a loop's headsigns change along the way).
      if (routeDirections(f).length < 2) continue;
      const dirs = boardableDirections(f, within);
      if (dirs.length) out.set(f.routeId, dirs);
    }
    return out;
  }, [nearCtx, nearby]);

  const done: Record<WizardStep, boolean> = {
    routes: !check.routes.length,
    stops: filesReady && !check.stops.length,
    when: !check.when.length,
    preview: false,
  };
  const index = WIZARD_STEPS.indexOf(step);
  const canNext = done[step] && (step !== 'routes' || filesReady);

  const next = () => {
    if (step === 'routes') go(pruneStops(draft, files), 'stops');
    else go(draft, WIZARD_STEPS[index + 1]);
  };
  // Back = the previous step (even if you arrived straight on a later one,
  // e.g. from a route page); on the first step it cancels.
  // On a later bus's first step, Back returns to the previous bus's stops.
  const back = () =>
    index > 0
      ? go(draft, WIZARD_STEPS[index - 1])
      : draft.prev.length
        ? go(removeLeg(draft), 'stops')
        : navigate(editing ? `/trips/${id}` : '/trips/new');

  const save = async () => {
    if (!check.canSave || saving) return;
    setSaving(true);
    try {
      const trip = draftToTrip(draft, check, autoName);
      let tripId = id;
      if (editing && id) {
        await updateSavedTrip(id, trip);
        void track('trip_edited');
      } else {
        tripId = (await createSavedTrip({ ...trip, defaultView: 'map' })).id;
        void track('trip_created');
        void track('wizard_completed');
      }
      navigate(`/trips/${tripId}`, { replace: true });
    } finally {
      setSaving(false);
    }
  };

  if (editing && saved === null) {
    return <EmptyState icon={AlertTriangle} title="Trip not found" description="It may have been deleted." />;
  }
  if (!routes || !stops || (editing && !params.has('routes'))) {
    return <p className="text-sm text-ink-500">Loading…</p>;
  }

  return (
    <div>
      <PageHeader
        title={editing ? 'Edit trip' : 'Trip by bus route'}
        actions={
          editing ? (
            <Link to={`/trips/${id}/edit`} className="btn-ghost px-2 py-1 text-xs">
              <Navigation size={14} aria-hidden /> Edit by location
            </Link>
          ) : undefined
        }
      />
      <StepBar step={step} done={done} onGo={(s) => go(s === 'routes' ? draft : pruneStops(draft, files), s)} />

      {draft.prev.length > 0 && (step === 'routes' || step === 'stops') && (
        <EarlierBuses
          draft={draft}
          routeById={routeById}
          stopById={stopById}
          onRemove={() => go(removeLeg(draft), 'stops')}
        />
      )}

      {step === 'routes' && draft.prev.length === 0 && (
        <div className="card mb-5 p-4">
          {finding ? (
            <>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="font-semibold">Start from a stop</h2>
                <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => setFinding(false)}>
                  <X size={14} aria-hidden /> Close
                </button>
              </div>
              <StopFinder
                stops={stops}
                stopById={stopById}
                routeById={routeById}
                onPick={(stopId) => {
                  setFinding(false);
                  go({ ...draft, board: stopId, alight: undefined }, 'routes', true);
                }}
              />
            </>
          ) : (
            <button type="button" className="btn-secondary w-full" onClick={() => setFinding(true)}>
              <LocateFixed size={16} aria-hidden /> {draft.board ? 'Start from a different stop' : 'Start from a stop near you or a place'}
            </button>
          )}
        </div>
      )}
      {step === 'routes' && (
        <StepRoutes
          routes={routes}
          isSelected={(r, dir) => isDirectionSelected(draft, r, dir)}
          directions={draft.prev.length ? nearDirections : undefined}
          favourites={favourites}
          boardStop={draft.board ? stopById.get(draft.board) : undefined}
          near={nearRoutes}
          onToggle={(r, dir, offered) => go(toggleDirection(draft, r, dir, offered), step, true)}
        />
      )}
      {step === 'stops' &&
        (filesReady ? (
          <StepStops
            files={files}
            routeById={routeById}
            stopById={stopById}
            board={draft.board}
            alight={draft.alight}
            check={check}
            nearby={nearby}
            legIndex={draft.prev.length}
            onBoard={(b) => update({ board: b, alight: undefined })}
            onAlight={(a) => update({ alight: a })}
          />
        ) : (
          <p className="text-sm text-ink-500">Loading stops…</p>
        ))}
      {step === 'stops' && done.stops && canAddLeg(draft) && (
        <div className="mt-4 space-y-1">
          <button type="button" className="btn-secondary w-full" onClick={() => go(addLeg(draft, check), 'routes')}>
            <Plus size={16} /> Add another bus
          </button>
          <p className="text-center text-xs text-ink-500 dark:text-ink-400">
            For a transfer: catch another bus where you get off, or within a 1 km walk (up to {MAX_LEGS} buses).
          </p>
        </div>
      )}
      {step === 'when' && <StepWhen draft={draft} problems={check.when} onChange={update} />}
      {step === 'preview' && (
        <StepPreview
          draft={draft}
          check={check}
          ctx={ctx}
          routeById={routeById}
          stopById={stopById}
          autoName={autoName}
          now={now}
          onName={(name) => update({ name })}
        />
      )}

      {/* Back / Next, kept in reach above the phone's tab bar. */}
      <div className="sticky bottom-0 z-20 -mx-4 mt-6 border-t border-ink-200 bg-ink-50/95 px-4 py-3 backdrop-blur dark:border-ink-800 dark:bg-ink-950/95 md:mx-0 md:rounded-2xl md:border">
        <div className="flex items-center gap-2">
          <button type="button" className="btn-secondary" onClick={back}>
            <ChevronLeft size={16} /> {index > 0 || draft.prev.length > 0 ? 'Back' : 'Cancel'}
          </button>
          <span className="min-w-0 flex-1 truncate text-center text-xs text-ink-500">
            {!done[step] && step !== 'preview' && (check[step as 'routes' | 'stops' | 'when'][0] ?? '')}
          </span>
          {step === 'preview' ? (
            <button type="button" className="btn-primary" disabled={!check.canSave || saving} onClick={() => void save()}>
              <Save size={16} /> {editing ? 'Save changes' : 'Save trip'}
            </button>
          ) : (
            <button type="button" className="btn-primary" disabled={!canNext} onClick={next}>
              Next <ChevronRight size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Multi-step trips: the buses already chosen, and "Remove this bus" for the one being edited. */
function EarlierBuses({
  draft,
  routeById,
  stopById,
  onRemove,
}: {
  draft: TripDraft;
  routeById: ReadonlyMap<string, RouteInfoT>;
  stopById: ReadonlyMap<string, StopInfoT>;
  onRemove: () => void;
}) {
  const name = (id: string) => shortStopName(stopById.get(id)?.name ?? id);
  const from = transferFrom(draft)!;
  const walk = draft.board ? walkBetween(from, draft.board, stopById) : null;
  return (
    <div className="card mb-5 divide-y divide-ink-100 text-sm dark:divide-ink-800">
      {draft.prev.map((l, i) => (
        <div key={i} className="flex items-center gap-2 px-4 py-2.5">
          <span className="label w-12 shrink-0">Bus {i + 1}</span>
          <span className="flex shrink-0 gap-1">
            {l.routeIds.map((r) => {
              const route = routeById.get(r);
              return route && <RouteChip key={r} route={route} size="sm" />;
            })}
          </span>
          <span className="min-w-0 truncate text-ink-600 dark:text-ink-400">
            {name(l.board)} → {name(l.alight)}
          </span>
        </div>
      ))}
      <div className="flex items-center gap-2 px-4 py-2.5">
        <span className="label w-12 shrink-0">Bus {draft.prev.length + 1}</span>
        <span className="min-w-0 flex-1 truncate text-ink-600 dark:text-ink-400">
          From {name(from)}
          {walk && walk.meters > 0 && (
            <span className="ml-1 inline-flex items-center gap-1">
              <Footprints size={13} aria-hidden /> {formatDistance(walk.meters)} · {walk.minutes} min walk
            </span>
          )}
        </span>
        <button type="button" className="btn-ghost shrink-0 px-2 py-1 text-xs" onClick={onRemove}>
          <X size={14} /> Remove this bus
        </button>
      </div>
    </div>
  );
}

