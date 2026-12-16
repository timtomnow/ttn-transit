import type { RtAllResponse } from '@/data/realtimeTypes';

export type RtStatus =
  /** No Worker URL configured (VITE_RT_BASE_URL): timetable only. */
  | 'disabled'
  | 'loading'
  /** Fresh data. */
  | 'live'
  /** Data is getting old, or the Worker served its last good copy. */
  | 'stale'
  /** Can't reach live data (or it's too old to trust): timetable only. */
  | 'offline';

/** Feed age thresholds (seconds). BC Transit regenerates roughly every 15–30 s. */
export const LIVE_MAX_AGE_SEC = 90;
export const STALE_MAX_AGE_SEC = 10 * 60;

/** Oldest feed timestamp across the three feeds (or fetch time if absent). */
export function dataTimestamp(data: RtAllResponse): number | undefined {
  const ts = Object.values(data.meta)
    .map((m) => ('error' in m ? undefined : (m.feedTs ?? m.fetchedAt)))
    .filter((t): t is number => t !== undefined);
  return ts.length ? Math.min(...ts) : undefined;
}

export function realtimeStatus(opts: {
  configured: boolean;
  data?: RtAllResponse;
  hasError: boolean;
  now: number;
}): { status: RtStatus; ageSec?: number } {
  if (!opts.configured) return { status: 'disabled' };
  if (!opts.data) return { status: opts.hasError ? 'offline' : 'loading' };
  const ts = dataTimestamp(opts.data);
  const ageSec = ts !== undefined ? Math.max(0, Math.round((opts.now - ts) / 1000)) : undefined;
  const servedStale = Object.values(opts.data.meta).some((m) => 'stale' in m && m.stale);
  if (ageSec === undefined || ageSec > STALE_MAX_AGE_SEC) return { status: 'offline', ageSec };
  if (servedStale || opts.hasError || ageSec > LIVE_MAX_AGE_SEC) return { status: 'stale', ageSec };
  return { status: 'live', ageSec };
}

/** Realtime is only trusted for predictions when live or stale (not offline). */
export const usable = (s: RtStatus) => s === 'live' || s === 'stale';
