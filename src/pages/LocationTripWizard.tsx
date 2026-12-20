// "Trip by location" (Phase 15): /trips/new/location. You say where you start
// and where you're going (a stop, a place or street, or your location), and
// when; Nansit suggests the buses, worked out on the device from the
// timetable (lib/suggest). The chosen buses become an ordinary saved trip
// (stops and routes only; the places only name it).
//
// URL: ?from=&to= (me | stop:<id> | place:<id>), step, when/time/days,
// trip=<routes:board:alight|…> (the chosen buses), name, via=<route id>
// (from a route page: trips using it first). Your location is never in the
// URL: 'me' asks for it again.

import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowUpDown, ChevronLeft, ChevronRight, Footprints, Info, Save } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { RouteChip } from '@/components/ui/RouteChip';
import { StepBar } from '@/components/wizard/parts';
import { StepWhen } from '@/components/wizard/StepWhen';
import { StepPreview } from '@/components/wizard/StepPreview';
import { LocationField, type ResolvedLoc } from '@/components/wizard/LocationField';
import { SuggestionCard } from '@/components/wizard/SuggestionCard';
import { usePlaces, useRoutes, useSchedule, useStops } from '@/data/hooks';
import type { LatLon } from '@/data/placeTypes';
import { createSavedTrip } from '@/db/repo';
import { useGeolocation } from '@/hooks/useGeolocation';
import { useNow } from '@/hooks/useRealtime';
import { track } from '@/lib/analytics';
import { formatClock, formatDay } from '@/lib/format';
import { departureAnchor } from '@/lib/schedule';
import {
  buildNetwork,
  legsFromParam,
  legsKey,
  legsToParam,
  locToParam,
  parseLoc,
  sameLoc,
  suggestTrips,
  type LocSpec,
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
  useEffect(() => void track('wizard_started'), []);

  const step: Step = (STEPS as readonly string[]).includes(params.get('step') ?? '') ? (params.get('step') as Step) : 'where';
  const from = parseLoc(params.get('from'));
  const to = parseLoc(params.get('to'));
  const via = params.get('via') ?? undefined;
  const legs = useMemo(() => legsFromParam(params.get('trip')), [params]);
  // When, read like the other wizard's draft (same URL keys and defaults).
  const when: Pick<TripDraft, 'when' | 'time' | 'days'> = {
    when: params.get('when') === 'fixed' ? 'fixed' : 'now',
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(params.get('time') ?? '') ? params.get('time')! : EMPTY_DRAFT.time,
    days: params.has('days')
      ? [...new Set((params.get('days') ?? '').split('').map(Number))].filter((d) => d >= 0 && d <= 6).sort()
      : EMPTY_DRAFT.days,
  };
  const name = params.has('name') ? (params.get('name') ?? '') : undefined;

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
    set({ from: f ? locToParam(f) : null, to: t ? locToParam(t) : null, trip: null });

  const { data: routes } = useRoutes();
  const { data: stops } = useStops();
  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);
  const { data: places } = usePlaces(from?.kind === 'place' || to?.kind === 'place');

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
  useEffect(() => {
    if (step === 'buses') setSearchNow(Date.now());
  }, [step]);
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

  const files = useMemo(() => (ctx ? [...ctx.routes.values()] : []), [ctx]);
  const selectedKey = legs.length ? legsKey(legs) : undefined;
  const pick = (s: Suggestion) => set({ trip: legsToParam(s.legs.map((l) => ({ routeIds: l.routeIds, board: l.board, alight: l.alight }))) });
  const toggleRoute = (leg: number, routeId: string) => {
    const next = legs.map((l, i) => {
      if (i !== leg) return l;
      const has = l.routeIds.includes(routeId);
      if (has && l.routeIds.length === 1) return l; // keep at least one
      return { ...l, routeIds: has ? l.routeIds.filter((r) => r !== routeId) : [...l.routeIds, routeId].sort() };
    });
    set({ trip: legsToParam(next) });
  };

  // ── The trip as a draft (for the preview, the checks and saving) ──
  const last = legs[legs.length - 1];
  const draft: TripDraft = {
    ...EMPTY_DRAFT,
    ...when,
    prev: legs.slice(0, -1),
    routeIds: last?.routeIds ?? [],
    board: last?.board,
    alight: last?.alight,
    name,
  };
  const lastFiles = files.filter((f) => draft.routeIds.includes(f.routeId));
  const check = checkDraft(draft, lastFiles, stopById);
  // Names for the trip title: a place's own name, a stop's short name; for
  // "my location", the stop you get on or off at.
  const endLabel = (l: LocSpec | undefined, shown: ResolvedLoc | undefined, stopId: string) =>
    l?.kind === 'place' && shown ? shown.name : shortStopName(stopById.get(l?.kind === 'stop' ? l.id : stopId)?.name ?? stopId);
  const nums = legs.map((l) => l.routeIds.map((id) => routeById.get(id)?.short ?? id).join('/')).join(' › ');
  const autoName = legs.length ? `${nums} · ${endLabel(from, A.shown, legs[0].board)} → ${endLabel(to, B.shown, last.alight)}` : 'New trip';

  const whenProblems =
    when.when === 'fixed' && !when.days.length ? ['Pick at least one day.'] : [];
  const done: Record<Step, boolean> = {
    where: !!A.points && !!B.points && !sameLoc(from, to),
    when: !whenProblems.length,
    buses: legs.length > 0 && check.canSave,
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
          ? legs.length
            ? ''
            : 'Pick one of the suggestions.'
          : '';

  const save = async () => {
    if (!check.canSave || saving) return;
    setSaving(true);
    try {
      const trip = draftToTrip(draft, check, autoName);
      const saved = await createSavedTrip({ ...trip, defaultView: 'map' });
      void track('trip_created');
      void track('wizard_completed');
      navigate(`/trips/${saved.id}`, { replace: true });
    } finally {
      setSaving(false);
    }
  };

  if (!routes || !stops) return <p className="text-sm text-ink-500">Loading…</p>;

  return (
    <div>
      <PageHeader title="Trip by location" />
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
              trip: null,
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
            Best first: shortest trip, least walking, fewest changes. Times are scheduled.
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
                result.suggestions.map((s) => {
                  const selected = s.key === selectedKey;
                  return (
                    <SuggestionCard
                      key={s.key}
                      s={s}
                      selected={selected}
                      chosenRoutes={selected ? legs.map((l) => l.routeIds) : undefined}
                      alsoRoutes={selected ? s.legs.map((l) => connectingRoutes(files, l.board, l.alight).sort()) : undefined}
                      routeById={routeById}
                      stopById={stopById}
                      onSelect={() => (selected ? undefined : pick(s))}
                      onToggleRoute={toggleRoute}
                    />
                  );
                })
              )}
            </>
          )}
        </div>
      )}

      {step === 'preview' &&
        (ctx && legs.length ? (
          <StepPreview
            draft={draft}
            check={check}
            ctx={ctx}
            routeById={routeById}
            stopById={stopById}
            autoName={autoName}
            now={now}
            onName={(n) => set({ name: n === autoName ? null : n })}
          />
        ) : (
          <p className="text-sm text-ink-500">Loading…</p>
        ))}

      {/* Back / Next, kept in reach above the phone's tab bar. */}
      <div className="sticky bottom-[calc(72px+var(--safe-bottom))] z-20 -mx-4 mt-6 border-t border-ink-200 bg-ink-50/95 px-4 py-3 backdrop-blur dark:border-ink-800 dark:bg-ink-950/95 md:bottom-0 md:mx-0 md:rounded-2xl md:border">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => (index > 0 ? set({}, STEPS[index - 1]) : navigate('/trips/new'))}
          >
            <ChevronLeft size={16} /> Back
          </button>
          <span className="min-w-0 flex-1 truncate text-center text-xs text-ink-500">{blocker}</span>
          {step === 'preview' ? (
            <button type="button" className="btn-primary" disabled={!check.canSave || saving} onClick={() => void save()}>
              <Save size={16} /> Save trip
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
