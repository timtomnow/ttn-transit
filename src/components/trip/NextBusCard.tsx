import type { RouteInfo } from '@/data/types';
import type { LiveTripOption } from '@/lib/realtime';
import { RouteChip } from '@/components/ui/RouteChip';
import { LiveBadge } from '@/components/realtime/LiveBadge';
import { describeArrival, formatClock, formatDelay, formatEta, isCountdown } from '@/lib/format';

/**
 * The bus to catch: route, countdown, Live/Scheduled, how late it's running,
 * and when it gets to the get-off stop.
 */
export function NextBusCard({
  option,
  route,
  now,
  alightName,
  detail,
  empty,
  compact = false,
}: {
  option?: LiveTripOption;
  route?: RouteInfo;
  now: number;
  alightName?: string;
  /** e.g. "Bus near 2nd St at Howard Ave". */
  detail?: string;
  /** Shown when there's no bus to catch. */
  empty: string;
  compact?: boolean;
}) {
  if (!option) return <p className="text-sm text-ink-500 dark:text-ink-400">{empty}</p>;
  const { board, alight } = option;
  const p = board.prediction;
  const eta = formatEta(p.at, now);
  const moved = p.kind === 'live' && Math.abs(p.at - p.scheduledAt) >= 60_000;
  return (
    <div className="flex items-start gap-3">
      <p className="sr-only">
        {describeArrival({ ...p, now, routeShort: route?.short })}
        {alightName ? ` Gets to ${alightName} at ${formatClock(alight.prediction.at)}.` : ''}
        {detail ? ` ${detail}.` : ''}
      </p>
      {route && (
        <span aria-hidden>
          <RouteChip route={route} size={compact ? 'md' : 'lg'} />
        </span>
      )}
      <div className="min-w-0 flex-1" aria-hidden>
        <p className={`font-bold tabular-nums leading-none ${compact ? 'text-2xl' : 'text-4xl'}`}>{eta}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-600 dark:text-ink-400">
          <LiveBadge kind={p.kind} />
          {isCountdown(eta) && <span className="tabular-nums">{formatClock(p.at)}</span>}
          {p.kind === 'live' && p.delaySec !== undefined && (
            <span className={p.delaySec >= 60 ? 'text-amber-700 dark:text-amber-400' : ''}>{formatDelay(p.delaySec)}</span>
          )}
          {moved && <span className="text-xs line-through">{formatClock(p.scheduledAt)}</span>}
        </p>
        {alightName && (
          <p className="mt-1 truncate text-sm text-ink-600 dark:text-ink-400">
            Gets to {alightName} at <span className="tabular-nums">{formatClock(alight.prediction.at)}</span>
          </p>
        )}
        {detail && <p className="mt-0.5 truncate text-xs text-ink-500">{detail}</p>}
      </div>
    </div>
  );
}
