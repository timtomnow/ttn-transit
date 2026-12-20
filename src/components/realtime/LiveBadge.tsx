import type { PredictionKind } from '@/lib/realtime';

const STYLES: Record<PredictionKind, { label: string; cls: string }> = {
  live: { label: 'Live', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' },
  scheduled: { label: 'Scheduled', cls: 'bg-ink-100 text-ink-600 dark:bg-ink-800 dark:text-ink-400' },
  unassigned: { label: 'No bus assigned', cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-400' },
  nodata: { label: 'Scheduled', cls: 'bg-ink-100 text-ink-600 dark:bg-ink-800 dark:text-ink-400' },
  canceled: { label: 'Canceled', cls: 'bg-red-500/15 text-red-700 dark:text-red-400' },
  skipped: { label: 'Not stopping', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-400' },
  passed: { label: 'Departed', cls: 'bg-ink-100 text-ink-600 dark:bg-ink-800 dark:text-ink-300' },
};

/**
 * "Live" vs "Scheduled" (plus no bus assigned / canceled / not stopping /
 * departed). Always shown next to a time. "No bus assigned" times are the
 * timetable's.
 */
export function LiveBadge({ kind }: { kind: PredictionKind }) {
  const { label, cls } = STYLES[kind];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>
      {kind === 'live' && (
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60 motion-reduce:animate-none" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
        </span>
      )}
      {label}
    </span>
  );
}
