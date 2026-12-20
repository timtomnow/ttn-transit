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
  tripless = 0,
}: {
  status: RtStatus;
  count: number;
  /** e.g. "route 20" or "routes 1 · 9 · 30". */
  routesLabel: string;
  /** Stop maps: how many of those buses are on their way to this stop. */
  headingHere?: number;
  /** Trip-less buses drawn nearby as "*" (not counted above). */
  tripless?: number;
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
    <>
      <p className="mt-2 flex items-center gap-1.5 text-sm text-ink-600 dark:text-ink-400" role="status">
        <Bus size={14} aria-hidden className="shrink-0" />
        {text}
      </p>
      {tripless > 0 && <TriplessNote count={tripless} />}
    </>
  );
}

/** The "*" buses: what they are, in one line. */
export function TriplessNote({ count }: { count: number }) {
  return (
    <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
      <span className="font-bold">*</span> {count === 1 ? 'One bus nearby is' : `${count} buses nearby are`} reporting
      a position but no trip, so its route is unknown. It may be in service, between trips or going to the garage.
    </p>
  );
}
