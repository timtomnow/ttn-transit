import type { DataMeta } from '@/data/types';
import { daysBetweenYmd, localParts, TRANSIT_TZ } from '@/lib/time';

export type FeedWindowStatus = {
  status: 'ok' | 'expiring' | 'expired' | 'not-started';
  /** Days of service left after today (0 = today is the last covered day). */
  daysLeft: number;
};

/** Warn when the schedule data is about to run out (CI should refresh it nightly). */
export function feedWindowStatus(
  meta: Pick<DataMeta, 'feedStart' | 'feedEnd' | 'timezone'>,
  now: number,
  warnDays = 3,
): FeedWindowStatus {
  const today = localParts(now, meta.timezone || TRANSIT_TZ).ymd;
  const daysLeft = daysBetweenYmd(today, meta.feedEnd);
  if (meta.feedStart && today < meta.feedStart) return { status: 'not-started', daysLeft };
  if (daysLeft < 0) return { status: 'expired', daysLeft };
  if (daysLeft <= warnDays) return { status: 'expiring', daysLeft };
  return { status: 'ok', daysLeft };
}
