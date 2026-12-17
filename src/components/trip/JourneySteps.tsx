import { Clock, Footprints, MapPin } from 'lucide-react';
import type { RouteInfo, StopInfo } from '@/data/types';
import type { Journey } from '@/lib/realtime';
import { RouteChip } from '@/components/ui/RouteChip';
import { LiveBadge } from '@/components/realtime/LiveBadge';
import { formatClock } from '@/lib/format';
import { formatDistance, shortStopName } from '@/lib/trip';


/**
 * A multi-step journey, step by step (Phase 12): each bus with its times,
 * and at each change the walk (distance + minutes) and the wait at the next
 * stop. Then the arrival.
 */
export function JourneySteps({
  journey,
  routeById,
  stopById,
  badges = true,
}: {
  journey: Journey;
  routeById: ReadonlyMap<string, RouteInfo>;
  stopById: ReadonlyMap<string, StopInfo>;
  /** Show Live/Scheduled badges (off in the wizard preview: always scheduled). */
  badges?: boolean;
}) {
  const name = (id: string) => shortStopName(stopById.get(id)?.name ?? id);
  const last = journey.legs[journey.legs.length - 1];
  return (
    <ol className="space-y-0 text-sm">
      {journey.legs.map((o, i) => {
        const route = routeById.get(o.routeId);
        const t = journey.transfers[i];
        return (
          <li key={`${o.tripId}:${o.serviceDay}`}>
            <div className="flex items-start gap-3 py-2">
              <span className="w-11 shrink-0">{route && <RouteChip route={route} size="sm" />}</span>
              <span className="min-w-0 flex-1">
                <span className="block">
                  <span className="font-semibold tabular-nums">{formatClock(o.board.prediction.at)}</span> {name(o.board.stopId)}
                  {' → '}
                  <span className="font-semibold tabular-nums">{formatClock(o.alight.prediction.at)}</span> {name(o.alight.stopId)}
                </span>
                {badges && (
                  <span className="mt-0.5 flex items-center gap-2 text-xs text-ink-500 dark:text-ink-400">
                    <LiveBadge kind={o.board.prediction.kind} />
                    {Math.max(1, Math.round((o.alight.prediction.at - o.board.prediction.at) / 60_000))} min ride
                  </span>
                )}
              </span>
            </div>
            {t && (
              <div className="ml-[1.375rem] space-y-1 border-l-2 border-dashed border-ink-300 py-1.5 pl-[1.625rem] text-ink-600 dark:border-ink-700 dark:text-ink-400">
                <p className="flex items-center gap-1.5">
                  <Footprints size={14} className="shrink-0" aria-hidden />
                  {t.walk.meters === 0
                    ? 'Change at the same stop'
                    : `Walk ${formatDistance(t.walk.meters)} (${t.walk.minutes} min) to ${name(t.walk.toStopId)}`}
                </p>
                <p className="flex items-center gap-1.5">
                  <Clock size={14} className="shrink-0" aria-hidden />
                  Wait {t.waitMin} min
                  {t.waitMin <= 3 && (
                    <span className="rounded-full bg-amber-500/15 px-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                      Tight
                    </span>
                  )}
                </p>
              </div>
            )}
          </li>
        );
      })}
      {journey.complete ? (
        <li className="flex items-center gap-3 py-2">
          <span className="flex w-11 shrink-0 justify-center text-ink-500" aria-hidden>
            <MapPin size={16} />
          </span>
          <span>
            Arrive {name(last.alight.stopId)} at{' '}
            <span className="font-semibold tabular-nums">{formatClock(journey.arriveAt!)}</span>
          </span>
        </li>
      ) : (
        <li className="py-2 text-amber-700 dark:text-amber-400">No connecting bus found after this one.</li>
      )}
    </ol>
  );
}

/** One line per journey for lists: "8:05 [15] › 8:28 [40]" (the caller adds the arrival). */
export function JourneyLine({
  journey,
  routeById,
}: {
  journey: Journey;
  routeById: ReadonlyMap<string, RouteInfo>;
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
      {journey.legs.map((o, i) => {
        const route = routeById.get(o.routeId);
        return (
          <span key={i} className="flex items-center gap-1.5">
            {i > 0 && <span className="text-ink-500 dark:text-ink-400">›</span>}
            <span className="font-semibold tabular-nums">{formatClock(o.board.prediction.at)}</span>
            {route && <RouteChip route={route} size="sm" />}
          </span>
        );
      })}
    </span>
  );
}
