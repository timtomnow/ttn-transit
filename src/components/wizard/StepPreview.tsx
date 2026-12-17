import { useMemo } from 'react';
import { ArrowRight, Info } from 'lucide-react';
import type { RouteInfo, StopInfo } from '@/data/types';
import type { ScheduleContext } from '@/lib/schedule';
import type { TripLeg } from '@/types';
import { RouteChip } from '@/components/ui/RouteChip';
import { LiveBadge } from '@/components/realtime/LiveBadge';
import { departureAnchor, tripOptions } from '@/lib/schedule';
import { tripBoard } from '@/lib/realtime';
import { draftDeparture, formatDays, formatDistance, shortStopName, tripWalks, type DraftCheck, type TripDraft } from '@/lib/trip';
import { JourneySteps } from '@/components/trip/JourneySteps';
import { formatClock, formatDay, formatEta, formatHhmm } from '@/lib/format';

/** Step 4: name it, check the summary and the next few buses, save. */
export function StepPreview({
  draft,
  check,
  ctx,
  routeById,
  stopById,
  autoName,
  now,
  onName,
}: {
  draft: TripDraft;
  check: DraftCheck;
  ctx?: ScheduleContext;
  routeById: ReadonlyMap<string, RouteInfo>;
  stopById: ReadonlyMap<string, StopInfo>;
  autoName: string;
  now: number;
  onName: (name: string) => void;
}) {
  const departure = draftDeparture(draft);
  const anchor = departureAnchor(departure, now);
  const minute = Math.floor(now / 60_000);

  // Multi-step trips: every bus, and the next journeys with their changes.
  const legs = useMemo((): TripLeg[] | null => {
    if (!check.canSave || !draft.board || !draft.alight) return null;
    const stop = (stopId: string) => ({ kind: 'stop' as const, stopId });
    return [
      ...draft.prev.map((l) => ({ routeIds: l.routeIds, board: stop(l.board), alight: stop(l.alight) })),
      { routeIds: check.connecting, board: stop(draft.board), alight: stop(draft.alight) },
    ];
  }, [check.canSave, check.connecting, draft.prev, draft.board, draft.alight]);
  const multi = (legs?.length ?? 0) > 1;
  const walks = useMemo(() => (legs ? tripWalks({ legs }, stopById) : []), [legs, stopById]);
  const journeys = useMemo(() => {
    if (!ctx || !legs || !multi) return [];
    const b = tripBoard(ctx, undefined, { legs, departure }, now, { count: 3, walks });
    return (b.journeys ?? []).filter((j) => j.complete).slice(0, 3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, legs, multi, walks, draft.when, draft.time, draft.days, minute]);

  // The next 3 buses (from now, or from the set time), scheduled times.
  const next = useMemo(() => {
    if (!ctx || !check.canSave || !draft.board || !draft.alight || multi) return [];
    const leg: TripLeg = {
      routeIds: check.connecting,
      board: { kind: 'stop', stopId: draft.board },
      alight: { kind: 'stop', stopId: draft.alight },
    };
    return tripOptions(ctx, leg, { from: anchor.at, limit: 3 });
    // anchor.at changes every render for "Now"; recompute once a minute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, check.canSave, check.connecting, draft.board, draft.alight, draft.when, draft.time, draft.days, minute, multi]);

  const whenText =
    departure.kind === 'now'
      ? 'Now: the next buses whenever you open it'
      : `${formatHhmm(departure.time)} · ${formatDays(departure.days)}`;

  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold">Check and save</h2>

      <label className="block">
        <span className="label mb-1">Trip name</span>
        <input
          className="input text-base"
          value={draft.name ?? ''}
          placeholder={autoName}
          onChange={(e) => onName(e.target.value)}
          maxLength={80}
        />
        <span className="mt-1 block text-xs text-ink-500">Leave blank to use “{autoName}”.</span>
      </label>

      <dl className="card divide-y divide-ink-100 text-sm dark:divide-ink-800">
        {multi && legs?.map((l, i) => <LegRow key={i} n={i + 1} leg={l} walk={walks[i]} routeById={routeById} stopById={stopById} />)}
        {!multi && (
          <div className="flex items-center gap-3 px-4 py-3">
          <dt className="w-16 shrink-0 text-ink-500">Routes</dt>
          <dd className="flex flex-wrap items-center gap-1.5">
            {check.connecting.map((id, i) => {
              const r = routeById.get(id);
              return (
                <span key={id} className="flex items-center gap-1.5">
                  {i > 0 && <span className="text-ink-500 dark:text-ink-400">or</span>}
                  {r && <RouteChip route={r} size="sm" />}
                </span>
              );
            })}
          </dd>
          </div>
        )}
        {!multi && (
          <div className="flex items-center gap-3 px-4 py-3">
          <dt className="w-16 shrink-0 text-ink-500">Stops</dt>
          <dd className="min-w-0">
            <span className="font-medium">{draft.board && stopById.get(draft.board)?.name}</span>
            <ArrowRight size={14} className="mx-1 inline text-ink-400" aria-label="to" />
            <span className="font-medium">{draft.alight && stopById.get(draft.alight)?.name}</span>
          </dd>
          </div>
        )}
        <div className="flex items-center gap-3 px-4 py-3">
          <dt className="w-16 shrink-0 text-ink-500">When</dt>
          <dd>{whenText}</dd>
        </div>
      </dl>

      {check.dropped.length > 0 && (
        <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          <Info size={16} className="mt-0.5 shrink-0" />
          Route {check.dropped.map((id) => routeById.get(id)?.short ?? id).join(' and ')} doesn’t go between these stops, so
          it’s left out.
        </p>
      )}

      {multi && (
        <section>
          <h3 className="label mb-1">{departure.kind === 'now' ? 'Next journeys' : 'Journeys from the set time'}</h3>
          <p className="mb-2 text-xs text-ink-500 dark:text-ink-400">
            Scheduled times. Each change allows 2 min plus 1 min per 100 m of walking.
          </p>
          <div className="space-y-3">
            {!ctx && <p className="card px-4 py-3 text-sm text-ink-500">Loading…</p>}
            {ctx && journeys.length === 0 && (
              <p className="card px-4 py-3 text-sm text-ink-500">No connecting buses found for this trip in the timetable.</p>
            )}
            {journeys.map((j) => (
              <div key={`${j.legs[0].tripId}:${j.legs[0].serviceDay}`} className="card px-4 py-1">
                <JourneySteps journey={j} routeById={routeById} stopById={stopById} badges={false} />
              </div>
            ))}
          </div>
        </section>
      )}

      <section hidden={multi}>
        <h3 className="label mb-1">{departure.kind === 'now' ? 'Next buses' : 'Buses from the set time'}</h3>
        <ul className="card divide-y divide-ink-100 px-4 dark:divide-ink-800">
          {!ctx && <li className="py-3 text-sm text-ink-500">Loading…</li>}
          {ctx && next.length === 0 && <li className="py-3 text-sm text-ink-500">No buses found for this trip in the timetable.</li>}
          {next.map((o) => {
            const r = routeById.get(o.routeId);
            return (
              <li key={`${o.tripId}:${o.serviceDay}`} className="flex items-center gap-3 py-3">
                {r && <RouteChip route={r} />}
                <span className="min-w-0 flex-1">
                  <span className="block whitespace-nowrap font-medium tabular-nums">
                    {formatClock(o.board.at)} → {formatClock(o.alight.at)}
                  </span>
                  <span className="flex items-center gap-2 text-xs text-ink-500 dark:text-ink-400">
                    <LiveBadge kind="scheduled" />
                    {Math.round(o.rideSec / 60)} min ride
                  </span>
                </span>
                <span className="shrink-0 text-sm font-semibold tabular-nums">
                  {departure.kind === 'now' ? formatEta(o.board.at, now) : formatDay(o.board.at, now)}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

/** Summary row for one bus of a multi-step trip, with the change that follows it. */
function LegRow({
  n,
  leg,
  walk,
  routeById,
  stopById,
}: {
  n: number;
  leg: TripLeg;
  walk?: { meters: number; minutes: number };
  routeById: ReadonlyMap<string, RouteInfo>;
  stopById: ReadonlyMap<string, StopInfo>;
}) {
  const name = (c: TripLeg['board']) => (c.kind === 'stop' ? shortStopName(stopById.get(c.stopId)?.name ?? c.stopId) : '');
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <dt className="w-16 shrink-0 text-ink-500">Bus {n}</dt>
      <dd className="min-w-0 space-y-1">
        <span className="flex flex-wrap items-center gap-1.5">
          {leg.routeIds.map((id, k) => {
            const r = routeById.get(id);
            return (
              <span key={id} className="flex items-center gap-1.5">
                {k > 0 && <span className="text-ink-500 dark:text-ink-400">or</span>}
                {r && <RouteChip route={r} size="sm" />}
              </span>
            );
          })}
        </span>
        <span className="block">
          {name(leg.board)} → {name(leg.alight)}
        </span>
        {walk && (
          <span className="block text-xs text-ink-500 dark:text-ink-400">
            Then {walk.meters === 0 ? 'change at the same stop' : `walk ${formatDistance(walk.meters)} (${walk.minutes} min)`}
          </span>
        )}
      </dd>
    </div>
  );
}
