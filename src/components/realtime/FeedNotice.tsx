import { CalendarX } from 'lucide-react';
import { useDataMeta } from '@/data/hooks';
import { useNow } from '@/hooks/useRealtime';
import { feedWindowStatus } from '@/lib/schedule';
import { formatYmd } from '@/lib/time';

/**
 * App-wide warning when the schedule data is about to run out or already has
 * (it covers ~3 weeks and is rebuilt nightly, so this means updates stopped
 * or the phone has been offline a long time). Renders nothing otherwise.
 */
export function FeedNotice() {
  const { data: meta } = useDataMeta();
  const now = useNow(0, 60 * 60_000);
  if (!meta) return null;
  const { status, daysLeft } = feedWindowStatus(meta, now);
  if (status === 'ok' || status === 'not-started') return null;
  const end = formatYmd(meta.feedEnd, { month: 'short', day: 'numeric' });
  return (
    <div
      className="mb-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
      role="status"
    >
      <CalendarX size={16} className="mt-0.5 shrink-0" aria-hidden />
      {status === 'expired' ? (
        <span>
          <strong className="font-semibold">Schedule data is out of date</strong> (it ended {end}), so times may be
          wrong. Open Nansit with an internet connection to update it.
        </span>
      ) : (
        <span>
          <strong className="font-semibold">
            Schedule data ends {daysLeft === 0 ? 'today' : daysLeft === 1 ? 'tomorrow' : end}.
          </strong>{' '}
          It normally updates every night; opening Nansit online refreshes it.
        </span>
      )}
    </div>
  );
}
