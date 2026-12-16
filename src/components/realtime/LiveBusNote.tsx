import { Bus } from 'lucide-react';
import type { RtStatus } from '@/lib/realtime';

/**
 * One line under a map saying how many live buses it shows, so an empty map
 * is never ambiguous ("none tracked" vs "live data unavailable").
 */
export function LiveBusNote({
  status,
  count,
  routesLabel,
  headingHere,
}: {
  status: RtStatus;
  count: number;
  /** e.g. "route 20" or "routes 1 · 9 · 30". */
  routesLabel: string;
  /** Stop maps: how many of those buses are on their way to this stop. */
  headingHere?: number;
}) {
  const text =
    status === 'disabled' || status === 'offline'
      ? 'Live bus positions unavailable'
      : status === 'loading'
        ? 'Finding live buses…'
        : count === 0
          ? `No ${routesLabel} buses are being tracked right now`
          : `${count} live bus${count === 1 ? '' : 'es'} on ${routesLabel}` +
            (headingHere ? ` · ${headingHere} on ${headingHere === 1 ? 'its' : 'their'} way here` : '') +
            (status === 'stale' ? ' (positions delayed)' : '');
  return (
    <p className="mt-2 flex items-center gap-1.5 text-sm text-ink-600 dark:text-ink-400" role="status">
      <Bus size={14} aria-hidden className="shrink-0" />
      {text}
    </p>
  );
}
