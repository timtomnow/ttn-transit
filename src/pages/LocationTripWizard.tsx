// "Trip by location" (Phase 15): /trips/new/location. You say where you start
// and where you're going (a stop, a place or street, or your location), and
// when; Nansit suggests the buses, worked out on the device from the
// timetable (lib/suggest). The chosen buses become an ordinary saved trip
// (stops and routes only; the places only name it).
//
// URL: ?from=&to= (me | stop:<id> | place:<id>), step, when/time/days,
// sel=<suggestion key~routes:board:alight|…~name;…> (the ticked suggestions,
// each saved as its own trip, with any changed stops/routes), via=<route id>
// (from a route page: trips using it first). Your location is never in the
// URL: 'me' asks for it again.

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowUpDown, Bus, ChevronLeft, ChevronRight, Footprints, Info, Save } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { RouteChip } from '@/components/ui/RouteChip';
import { StepBar } from '@/components/wizard/parts';
import { StepWhen } from '@/components/wizard/StepWhen';
import { StepPreview } from '@/components/wizard/StepPreview';
import { LocationField, type ResolvedLoc } from '@/components/wizard/LocationField';
import { EndsMap } from '@/components/wizard/EndsMap';
import { SuggestionCard } from '@/components/wizard/SuggestionCard';
import { usePlaces, useRoutes, useSchedule, useStops } from '@/data/hooks';
import type { LatLon } from '@/data/placeTypes';
import { createSavedTrip, updateSavedTrip, useSavedTrip } from '@/db/repo';
import { EmptyState } from '@/components/ui/EmptyState';
import { useGeolocation } from '@/hooks/useGeolocation';
import { useNow } from '@/hooks/useRealtime';
import { track } from '@/lib/analytics';
import { formatClock, formatDay } from '@/lib/format';
import { departureAnchor } from '@/lib/schedule';
import {
  alightChoices,
  buildNetwork,
  keyOfLegs,
  legFiles,
  locToParam,
  pickedFromParam,
  pickedToParam,
  refitLeg,
  parseLoc,
  sameLoc,
  suggestTrips,
  timeLegs,
  type LocSpec,
  type Picked,
  type Suggestion,
} from '@/lib/suggest';
import {
  checkDraft,
  connectingRoutes,
  draftDeparture,
  draftToTrip,
  EMPTY_DRAFT,
  formatDistance,
  shortStopName,
  walkMinutes,
  type TripDraft,
} from '@/lib/trip';

/** 'Today'/'Tomorrow' read mid-sentence in lower case; dates stay as they are. */
const dayWords = (d: string) => (d === 'Today' || d === 'Tomorrow' ? d.toLowerCase() : d);

const STEPS = ['where', 'when', 'buses', 'preview'] as const;
type Step = (typeof STEPS)[number];
const LABELS: Record<Step, string> = { where: 'Where', when: 'When', buses: 'Buses', preview: 'Preview' };

export function LocationTripWizard() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [saving, setSaving] = useState(false);
  // Editing a saved trip (/trips/:id/edit): it opens here with its first and
  // last stops as From / To and the trip as it is ticked ("Your trip now").
  const { id } = useParams();
  const editing = id !== undefined;
  const saved = useSavedTrip(id);
  useEffect(() => {
    if (!editing) void track('wizard_started');
  }, [editing]);

  const step: Step = (STEPS as readonly string[]).includes(params.get('step') ?? '') ? (params.get('step') as Step) : 'where';
  const from = parseLoc(params.get('from'));
  const to = parseLoc(params.get('to'));
  const via = params.get('via') ?? undefined;
  // The suggestions you ticked (each becomes its own trip), with any changed stops, routes or names.
  const picked = useMemo(() => pickedFromParam(params.get('sel')), [params]);
  // When, read like the other wizard's draft (same URL keys and defaults).
  const when: Pick<TripDraft, 'when' | 'time' | 'days'> = {
    when: params.get('when') === 'fixed' ? 'fixed' : 'now',
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(params.get('time') ?? '') ? params.get('time')! : EMPTY_DRAFT.time,
    days: params.has('days')
      ? [...new Set((params.get('days') ?? '').split('').map(Number))].filter((d) => d >= 0 && d <= 6).sort()
      : EMPTY_DRAFT.days,
  };

  /** Change URL values; `nextStep` adds a history entry, otherwise it replaces. */
  const set = (patch: Record<string, string | null>, nextStep?: Step) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === '') n.delete(k);
          else n.set(k, v);
        }
        if (nextStep) {
          if (nextStep === 'where') n.delete('step');
          else n.set('step', nextStep);
        }
        return n;
      },
      { replace: !nextStep },
    );
  // Changing where or when forgets the chosen buses (they may no longer fit).
  const setEnds = (f?: LocSpec, t?: LocSpec) =>
    set({ from: f ? locToParam(f) : null, to: t ? locToParam(t) : null, sel: null });

  const { data: routes } = useRoutes();
  const { data: stops } = useStops();
  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);
  const { data: places } = usePlaces(from?.kind === 'place' || to?.kind === 'place');

  // The saved trip's buses (editing), and the URL filled from them once
  // (unless a draft is already there, e.g. after a refresh).
  const savedLegs = useMemo(
    () =>
      saved?.legs.map((l) => ({
        routeIds: [...l.routeIds],
        board: l.board.kind === 'stop' ? l.board.stopId : l.board.fromStopId,
        alight: l.alight.kind === 'stop' ? l.alight.stopId : l.alight.fromStopId,
      })),
    [saved],
  );
  const originalKey = savedLegs?.length ? keyOfLegs(savedLegs) : undefined;
  useEffect(() => {
    if (!editing || !saved || !savedLegs?.length || params.has('from') || !routes || !stops) return;
    const short = (stopId: string) => shortStopName(stopById.get(stopId)?.name ?? stopId);
    const nums = savedLegs.map((l) => l.routeIds.map((r) => routeById.get(r)?.short ?? r).join('/')).join(' › ');
    const auto = `${nums} · ${short(savedLegs[0].board)} → ${short(savedLegs[savedLegs.length - 1].alight)}`;
    const p = new URLSearchParams();
    p.set('from', `stop:${savedLegs[0].board}`);
    p.set('to', `stop:${savedLegs[savedLegs.length - 1].alight}`);
    p.set('step', 'buses');
    if (saved.departure.kind === 'fixed') {
      p.set('when', 'fixed');
      if (saved.departure.time !== EMPTY_DRAFT.time) p.set('time', saved.departure.time);
      const days = [...saved.departure.days].sort().join('');
      if (days !== EMPTY_DRAFT.days.join('')) p.set('days', days);
    }
    p.set('sel', pickedToParam([{ key: keyOfLegs(savedLegs), legs: savedLegs, ...(saved.name !== auto && { name: saved.name }) }]));
    setParams(p, { replace: true });
  }, [editing, saved, savedLegs, params, routes, stops, stopById, routeById, setParams]);

  // Your location: asked for when an end is "me" (the URL never holds it).
  const geo = useGeolocation();
  const needMe = from?.kind === 'me' || to?.kind === 'me';
  const requestGeo = geo.request;
  useEffect(() => {
    if (needMe && geo.status === 'idle') requestGeo();
  }, [needMe, geo.status, requestGeo]);

  const resolve = (l?: LocSpec): { shown?: ResolvedLoc; points?: LatLon[] } => {
    if (!l) return {};
    if (l.kind === 'me') {
      return { shown: { kind: 'me', name: 'My location', detail: geo.status === 'locating' ? 'Finding you…' : undefined }, points: geo.point ? [geo.point] : undefined };
    }
    if (l.kind === 'stop') {
      const s = stopById.get(l.id);
      return s ? { shown: { kind: 'stop', name: s.name, detail: `Stop #${s.code}` }, points: [[s.lat, s.lon]] } : {};
    }
    const p = places?.find((x) => x.id === l.id);
    return p
      ? {
          shown: { kind: p.kind === 'street' ? 'street' : 'place', name: p.name, detail: [p.category, p.detail].filter(Boolean).join(' · ') },
          points: [...p.points],
        }
      : {};
  };
  const A = resolve(from);
  const B = resolve(to);
  // An end that can't be found (an old link, a place removed from the list).
  const missing = (l: LocSpec | undefined, r: { shown?: ResolvedLoc }) =>
    !!l && !r.shown && (l.kind === 'stop' || (l.kind === 'place' && !!places));
  const missingFrom = missing(from, A);
  const missingTo = missing(to, B);

  // ── Suggestions (every route's timetable; computed on the device) ──
  const allIds = useMemo(() => routes?.map((r) => r.id) ?? [], [routes]);
  const needCtx = step === 'buses' || step === 'preview';
  const { data: ctx } = useSchedule(needCtx && allIds.length ? allIds : null);
  const ctxReady = !!ctx && allIds.every((id) => ctx.routes.has(id));
  const net = useMemo(() => (ctxReady && ctx && stops ? buildNetwork(ctx, stops) : undefined), [ctxReady, ctx, stops]);
  const now = useNow(0, 30_000);
  // "Now" trips search from when you reached this step, so the list doesn't reshuffle while you read it.
  const [searchNow, setSearchNow] = useState(() => Date.now());
  // (Kept while you have picks, so they stay matched to their suggestions.)
  const hasPicks = picked.length > 0;
  useEffect(() => {
    if (step === 'buses' && !hasPicks) setSearchNow(Date.now());
  }, [step, hasPicks]);
  const start = when.when === 'fixed' ? departureAnchor(draftDeparture({ ...EMPTY_DRAFT, ...when }), searchNow).at : searchNow;
  const aKey = JSON.stringify(A.points ?? null);
  const bKey = JSON.stringify(B.points ?? null);
  const result = useMemo(
    () =>
      net && ctx && A.points && B.points && step === 'buses'
        ? suggestTrips({ ctx, net, from: A.points, to: B.points, start, preferRoute: via })
        : undefined,
    // A/B points by value (rebuilt every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [net, ctx, aKey, bKey, start, via, step],
  );

  // Editing: your trip as it is, timed like the suggestions (shown first).
  const current = useMemo(
    () =>
      editing && savedLegs?.length && net && ctx && A.points && B.points && step === 'buses'
        ? timeLegs({ ctx, net, legs: savedLegs, from: A.points, to: B.points, start })
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editing, savedLegs, net, ctx, aKey, bKey, start, step],
  );

  const files = useMemo(() => (ctx ? [...ctx.routes.values()] : []), [ctx]);
  const setPicked = (list: readonly Picked[]) => set({ sel: list.length ? pickedToParam(list) : null });
  const update = (key: string, f: (p: Picked) => Picked) => setPicked(picked.map((p) => (p.key === key ? f(p) : p)));
  // Editing changes one trip, so ticking a card replaces the pick.
  const toggleCard = (s: Suggestion) => {
    const on = picked.some((p) => p.key === s.key);
    const pick: Picked = { key: s.key, legs: s.legs.map((l) => ({ routeIds: l.routeIds, board: l.board, alight: l.alight })) };
    if (editing) {
      // Re-ticking your trip as it is keeps its name.
      const keep = s.key === originalKey ? picked.find((p) => p.key === s.key)?.name ?? saved?.name : undefined;
      setPicked(on ? [] : [{ ...pick, ...(s.key === originalKey && savedLegs && { legs: savedLegs }), ...(keep !== undefined && { name: keep }) }]);
    } else {
      setPicked(on ? picked.filter((p) => p.key !== s.key) : [...picked, pick]);
    }
  };
  const toggleRoute = (key: string, leg: number, routeId: string) =>
    update(key, (p) => ({
      ...p,
      legs: p.legs.map((l, i) => {
        if (i !== leg) return l;
        const has = l.routeIds.includes(routeId);
        if (has && l.routeIds.length === 1) return l; // keep at least one
        return { ...l, routeIds: has ? l.routeIds.filter((r) => r !== routeId) : [...l.routeIds, routeId].sort() };
      }),
    }));
  // A new first or last stop along the same buses; routes that no longer
  // make the ride drop out, and a get-off stop the bus no longer reaches moves
  // to the nearest one it does.
  const changeStop = (s: Suggestion, end: 'board' | 'alight', stopId: string) =>
    update(s.key, (p) => {
      const legs = p.legs.map((l) => ({ ...l }));
      if (end === 'board') legs[0].board = stopId;
      else legs[legs.length - 1].alight = stopId;
      const last = legs.length - 1;
      if (end === 'board' && last === 0 && !connectingRoutes(files, legs[0].board, legs[0].alight).length && B.points) {
        const dirFiles = legFiles(files, legs[0].routeIds, s.legs[0].directionId);
        const next = alightChoices(dirFiles, legs[0].board, stopById, B.points, 1)[0];
        if (next) legs[0].alight = next.stopId;
      }
      return { ...p, legs: legs.map((l) => refitLeg(files, l)) };
    });

  // ── Each pick as a draft (for the preview, the checks and saving) ──
  const draftOf = (p: Picked): TripDraft => {
    const last = p.legs[p.legs.length - 1];
    return {
      ...EMPTY_DRAFT,
      ...when,
      prev: p.legs.slice(0, -1),
      routeIds: last.routeIds,
      board: last.board,
      alight: last.alight,
      name: p.name,
    };
  };
  const checkOf = (d: TripDraft) => checkDraft(d, files.filter((f) => d.routeIds.includes(f.routeId)), stopById);
  // Names for the trip title: a place's own name; otherwise (a stop, or "my
  // location") the stop you actually get on or off at, which may differ from
  // the From / To stop after "Change stops" or when editing.
  const endLabel = (l: LocSpec | undefined, shown: ResolvedLoc | undefined, stopId: string) =>
    l?.kind === 'place' && shown ? shown.name : shortStopName(stopById.get(stopId)?.name ?? stopId);
  const autoNameOf = (p: Picked) => {
    const nums = p.legs.map((l) => l.routeIds.map((id) => routeById.get(id)?.short ?? id).join('/')).join(' › ');
    return `${nums} · ${endLabel(from, A.shown, p.legs[0].board)} → ${endLabel(to, B.shown, p.legs[p.legs.length - 1].alight)}`;
  };
  const trips = picked.map((p) => {
    const draft = draftOf(p);
    return { p, draft, check: checkOf(draft), autoName: autoNameOf(p) };
  });

  const whenProblems =
    when.when === 'fixed' && !when.days.length ? ['Pick at least one day.'] : [];
  const done: Record<Step, boolean> = {
    where: !!A.points && !!B.points && !sameLoc(from, to),
    when: !whenProblems.length,
    buses: trips.length > 0 && trips.every((t) => t.check.canSave),
    preview: false,
  };
  const index = STEPS.indexOf(step);
  const blocker =
    step === 'where'
      ? !from
        ? 'Choose where you start.'
        : !to
          ? 'Choose where you’re going.'
          : sameLoc(from, to)
            ? 'Start and end are the same.'
            : !A.points || !B.points
              ? needMe && geo.status !== 'ok' && geo.status !== 'locating'
                ? 'Your location isn’t available.'
                : 'Loading…'
              : ''
      : step === 'when'
        ? (whenProblems[0] ?? '')
        : step === 'buses'
          ? trips.length
            ? trips.length > 1
              ? `${trips.length} trips picked`
              : ''
            : 'Tick one or more suggestions.'
          : '';

  const canSave = trips.length > 0 && trips.every((t) => t.check.canSave) && (!editing || trips.length === 1);
  // Each pick is saved as its own trip; one trip opens it, several open My trips.
  // Editing: the one pick replaces the trip's buses, stops and When.
  const save = async () => {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      if (editing && id) {
        const t = trips[0];
        await updateSavedTrip(id, draftToTrip(t.draft, t.check, t.autoName));
        void track('trip_edited');
        navigate(`/trips/${id}`, { replace: true });
        return;
      }
      let lastId = '';
      for (const t of trips) {
        const saved = await createSavedTrip({ ...draftToTrip(t.draft, t.check, t.autoName), defaultView: 'map' });
        lastId = saved.id;
        void track('trip_created');
      }
      void track('wizard_completed');
      navigate(trips.length === 1 ? `/trips/${lastId}` : '/trips', { replace: true });
    } finally {
      setSaving(false);
    }
  };

  if (editing && saved === null) {
    return <EmptyState icon={AlertTriangle} title="Trip not found" description="It may have been deleted." />;
  }
  if (!routes || !stops || (editing && !params.has('from'))) return <p className="text-sm text-ink-500">Loading…</p>;

  return (
    <div>
      <PageHeader
        title={editing ? 'Edit trip' : 'Trip by location'}
        subtitle={editing ? saved?.name : undefined}
        actions={
          editing && id ? (
            <Link to={`/trips/${id}/edit/route`} className="btn-ghost px-2 py-1 text-xs">
              <Bus size={14} aria-hidden /> Edit by bus route
            </Link>
          ) : undefined
        }
      />
      <StepBar<Step>
        steps={STEPS}
        labels={LABELS}
        step={step}
        done={done}
        onGo={(s) => set({}, s)}
      />

      {step === 'where' && (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">Where are you going?</h2>
          <p className="text-sm text-ink-600 dark:text-ink-400">
            Pick a stop, a place or street, or your location for each end. Nansit then suggests the buses.
          </p>
          <LocationField
            label="From"
            value={from}
            resolved={missingFrom ? { kind: 'place', name: 'Not found', detail: 'Tap Change to choose again.' } : A.shown}
            geoStatus={geo.status}
            stops={stops}
            routeById={routeById}
            onChange={(v) => setEnds(v, to)}
          />
          <div className="flex justify-center">
            <button
              type="button"
              className="btn-ghost px-3 py-1.5 text-sm"
              onClick={() => setEnds(to, from)}
              disabled={!from && !to}
              aria-label="Swap start and end"
            >
              <ArrowUpDown size={16} aria-hidden /> Swap
            </button>
          </div>
          <LocationField
            label="To"
            value={to}
            resolved={missingTo ? { kind: 'place', name: 'Not found', detail: 'Tap Change to choose again.' } : B.shown}
            geoStatus={geo.status}
            stops={stops}
            routeById={routeById}
            onChange={(v) => setEnds(from, v)}
          />
          <EndsMap
            from={A.shown && A.points ? { name: A.shown.name, points: A.points } : undefined}
            to={B.shown && B.points ? { name: B.shown.name, points: B.points } : undefined}
          />
          {via && routeById.get(via) && (
            <p className="flex items-center gap-2 pt-1 text-xs text-ink-500 dark:text-ink-400">
              <Info size={14} aria-hidden /> Trips on route <RouteChip route={routeById.get(via)!} size="sm" /> will be
              suggested first.
            </p>
          )}
        </div>
      )}

      {step === 'when' && (
        <StepWhen
          draft={{ ...EMPTY_DRAFT, ...when }}
          problems={whenProblems}
          onChange={(patch) =>
            set({
              sel: null,
              ...(patch.when !== undefined && { when: patch.when === 'fixed' ? 'fixed' : null }),
              ...(patch.time !== undefined && { time: patch.time === EMPTY_DRAFT.time ? null : patch.time }),
              ...(patch.days !== undefined && {
                days: patch.days.join('') === EMPTY_DRAFT.days.join('') ? null : [...patch.days].sort().join(''),
              }),
            })
          }
        />
      )}

      {step === 'buses' && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Which buses?</h2>
          <p className="text-sm text-ink-600 dark:text-ink-400">
            {when.when === 'fixed'
              ? `Buses leaving after ${formatClock(start)}, ${dayWords(formatDay(start, searchNow))}. `
              : `The next buses from ${formatClock(start)}. `}
            Best first: the quickest trip with the least walking and fewest changes (waiting at home for a later bus doesn’t count against it). Times are scheduled.
          </p>
          {!A.points || !B.points ? (
            <p className="card px-4 py-3 text-sm text-ink-500">
              {missingFrom || missingTo || (needMe && geo.status !== 'ok' && geo.status !== 'locating')
                ? 'Choose where you start and where you’re going first (step 1).'
                : 'Loading…'}
            </p>
          ) : !result ? (
            <p className="text-sm text-ink-500">Finding buses…</p>
          ) : result.noStopsNearFrom || result.noStopsNearTo ? (
            <p className="card px-4 py-3 text-sm text-ink-500">
              There’s no bus stop within 2 km of {result.noStopsNearFrom ? 'where you start' : 'where you’re going'}.
            </p>
          ) : (
            <>
              {result.directM <= 2000 && (
                <p className="flex items-start gap-2 rounded-xl bg-accent/5 px-3 py-2 text-sm">
                  <Footprints size={16} className="mt-0.5 shrink-0" aria-hidden />
                  It’s only {formatDistance(result.directM)} in a straight line: about a {walkMinutes(result.directM)} min
                  walk.
                </p>
              )}
              {result.suggestions.length === 0 ? (
                <p className="card px-4 py-3 text-sm text-ink-500">
                  No buses make this trip in the 4 hours after that time. Try another time, or a stop or place nearby.
                </p>
              ) : (
                <>
                  <p className="text-xs text-ink-500 dark:text-ink-400">
                    {editing
                      ? 'Your trip as it is is ticked. Change its stops or routes, or tick another suggestion to switch to it.'
                      : 'Tick one, or several to save each as its own trip (e.g. the 5 and the 15A from different stops) and switch between them later.'}
                  </p>
                  {editing && !current && originalKey && !result.suggestions.some((s) => s.key === originalKey) && (
                    <p className="card px-4 py-3 text-sm text-ink-500">
                      Your trip now: none of its buses run in the 4 hours after this time.
                    </p>
                  )}
                  {[
                    ...(current && !result.suggestions.some((s) => s.key === current.key) ? [current] : []),
                    ...[...result.suggestions].sort(
                      (a, b) => Number(b.key === originalKey) - Number(a.key === originalKey),
                    ),
                  ].map((s) => (
                    <SuggestionCard
                      key={s.key}
                      badge={editing && s.key === originalKey ? 'Your trip now' : undefined}
                      s={s}
                      picked={picked.find((p) => p.key === s.key)}
                      files={files}
                      from={A.points!}
                      to={B.points!}
                      routeById={routeById}
                      stopById={stopById}
                      onToggle={() => toggleCard(s)}
                      onToggleRoute={(leg, r) => toggleRoute(s.key, leg, r)}
                      onChangeStop={(end, stopId) => changeStop(s, end, stopId)}
                    />
                  ))}
                </>
              )}
            </>
          )}
        </div>
      )}

      {step === 'preview' &&
        (ctx && trips.length ? (
          <div className="space-y-8">
            {trips.map((t, i) => (
              <section key={t.p.key} aria-label={`Trip ${i + 1}`}>
                {trips.length > 1 && <h2 className="label mb-2">Trip {i + 1} of {trips.length}</h2>}
                <StepPreview
                  draft={t.draft}
                  check={t.check}
                  ctx={ctx}
                  routeById={routeById}
                  stopById={stopById}
                  autoName={t.autoName}
                  now={now}
                  onName={(n) => update(t.p.key, (p) => ({ ...p, name: n === t.autoName || n === '' ? undefined : n }))}
                />
              </section>
            ))}
          </div>
        ) : (
          <p className="text-sm text-ink-500">{trips.length ? 'Loading…' : 'Go back and tick a suggestion.'}</p>
        ))}

      {/* Back / Next, kept in reach above the phone's tab bar. */}
      <div className="sticky bottom-0 z-20 -mx-4 mt-6 border-t border-ink-200 bg-ink-50/95 px-4 py-3 backdrop-blur dark:border-ink-800 dark:bg-ink-950/95 md:mx-0 md:rounded-2xl md:border">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => (index > 0 ? set({}, STEPS[index - 1]) : navigate(editing ? `/trips/${id}` : '/trips/new'))}
          >
            <ChevronLeft size={16} /> Back
          </button>
          <span className="min-w-0 flex-1 truncate text-center text-xs text-ink-500">{blocker}</span>
          {step === 'preview' ? (
            <button type="button" className="btn-primary" disabled={!canSave || saving} onClick={() => void save()}>
              <Save size={16} /> {editing ? 'Save changes' : trips.length > 1 ? `Save ${trips.length} trips` : 'Save trip'}
            </button>
          ) : (
            <button type="button" className="btn-primary" disabled={!done[step]} onClick={() => set({}, STEPS[index + 1])}>
              Next <ChevronRight size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
