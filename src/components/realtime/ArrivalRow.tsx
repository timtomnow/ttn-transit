import type { RouteInfo } from '@/data/types';
import type { Prediction } from '@/lib/realtime';
import { describeArrival, formatClock, formatDelay, formatEta, isCountdown } from '@/lib/format';
import { RouteChip } from '@/components/ui/RouteChip';
import { LiveBadge } from './LiveBadge';

/**
 * One upcoming bus: route, countdown, clock time, live/scheduled badge, how
 * late or early it's running, and optionally a headsign.
 * e.g. [15] Live · 2 min late · to Woodgrove        4 min / 9:24 am
 */
export function ArrivalRow({
  route,
  headsign,
  prediction,
  now,
  detail,
}: {
  route?: Pick<RouteInfo, 'short' | 'color' | 'textColor'>;
  /**
   * Shown in bold above the status line. Omit it when the route chip already
   * says enough (e.g. the stop page, which has a route legend), and pass
   * `detail` for a short direction instead.
   */
  headsign?: string;
  prediction: Prediction;
  now: number;
  /** Optional second line, e.g. where the bus is now. */
  detail?: string;
}) {
  const { kind, at, scheduledAt, delaySec } = prediction;
  const struck = kind === 'canceled' || kind === 'skipped';
  const moved = kind === 'live' && Math.abs(at - scheduledAt) >= 60_000;
  const eta = formatEta(at, now);
  const clock = formatClock(at);
  return (
    <div className="flex items-center gap-3 py-3">
      {/* Screen readers get one sentence; the badges and numbers below are for the eye. */}
      <span className="sr-only">
        {describeArrival({ ...prediction, now, routeShort: route?.short, headsign })}
        {detail ? ` ${detail}.` : ''}
      </span>
      <span aria-hidden className="shrink-0">
        {route ? <RouteChip route={route} /> : <span className="block h-8 w-11" />}
      </span>
      <div className="min-w-0 flex-1" aria-hidden>
        {headsign && <p className={`truncate font-medium ${struck ? 'text-ink-500 line-through dark:text-ink-400' : ''}`}>{headsign}</p>}
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-500 dark:text-ink-400">
          <LiveBadge kind={kind} />
          {kind === 'live' && delaySec !== undefined && (
            <span className={delaySec >= 60 ? 'text-amber-700 dark:text-amber-400' : ''}>
              {formatDelay(delaySec)}
            </span>
          )}
          {moved && <span className="line-through">{formatClock(scheduledAt)}</span>}
          {detail && <span className="truncate">{detail}</span>}
        </p>
      </div>
      <div aria-hidden className={`shrink-0 text-right ${struck ? 'text-ink-500 line-through dark:text-ink-400' : ''}`}>
        <p className="text-lg font-semibold tabular-nums">{eta}</p>
        {isCountdown(eta) && <p className="text-xs tabular-nums text-ink-500 dark:text-ink-400">{clock}</p>}
      </div>
    </div>
  );
}
