import { useEffect, useMemo, useState } from 'react';
import type { RtAllResponse } from '@/data/realtimeTypes';
import { useSettings } from '@/db/repo';
import {
  fetchRealtime,
  indexRealtime,
  realtimeBaseUrl,
  realtimeStatus,
  usable,
  type RealtimeIndex,
  type RtFeedSet,
  type RtStatus,
} from '@/lib/realtime';

const MAX_BACKOFF_MS = 2 * 60_000;

export type RealtimeState = {
  data?: RtAllResponse;
  /** Only set when the data is fresh enough to trust (live or stale). */
  index?: RealtimeIndex;
  status: RtStatus;
  ageSec?: number;
  error?: Error;
  /**
   * Add to Date.now() to get "now" for display. 0 for live data. For the
   * Worker's mock mode it shifts the clock to the sample snapshot's time, so
   * predictions line up during development.
   */
  clockOffsetMs: number;
};

/**
 * "Now" (plus an offset), re-rendering every `everyMs`. The offset is added at
 * render time, so a new offset (e.g. the mock clock) applies immediately
 * rather than on the next tick.
 */
export function useNow(offsetMs = 0, everyMs = 5000): number {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    setTick(Date.now());
    const id = setInterval(() => setTick(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return tick + offsetMs;
}

/**
 * Poll the realtime Worker for `routeIds` (null = don't poll; [] = all routes).
 * `feeds: 'positions'` fetches buses + alerts only (no arrival predictions).
 * - Polls every Settings → "Live update interval" seconds, only while the page
 *   is visible. It refreshes immediately when you come back to the app.
 * - Backs off exponentially on errors (up to 2 min) and keeps the last data.
 */
export function useRealtime(
  routeIds: readonly string[] | null,
  { feeds = 'all' }: { feeds?: RtFeedSet } = {},
): RealtimeState {
  const base = realtimeBaseUrl();
  const settings = useSettings();
  const pollMs = (settings?.pollSeconds ?? 15) * 1000;
  const key = routeIds ? [...new Set(routeIds)].sort().join(',') : null;
  const [data, setData] = useState<RtAllResponse>();
  const [error, setError] = useState<Error>();

  useEffect(() => {
    if (!base || key === null) return;
    const routes = key ? key.split(',') : undefined;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ctrl: AbortController | undefined;
    let failures = 0;
    let lastFetch = 0;

    const schedule = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(run, ms);
    };

    async function run() {
      if (document.visibilityState === 'hidden') return; // resumes on visibilitychange
      ctrl?.abort();
      ctrl = new AbortController();
      const mine = ctrl;
      lastFetch = Date.now();
      try {
        const d = await fetchRealtime(base!, routes, mine.signal, feeds);
        if (!alive) return;
        failures = 0;
        setData(d);
        setError(undefined);
      } catch (e) {
        if (!alive || mine.signal.aborted) return;
        failures++;
        setError(e instanceof Error ? e : new Error(String(e)));
      }
      if (alive) schedule(failures ? Math.min(pollMs * 2 ** failures, MAX_BACKOFF_MS) : pollMs);
    }

    const onVisibility = () => {
      if (document.visibilityState !== 'visible') {
        clearTimeout(timer);
        return;
      }
      const since = Date.now() - lastFetch;
      if (since >= pollMs) void run();
      else schedule(pollMs - since);
    };

    document.addEventListener('visibilitychange', onVisibility);
    void run();
    return () => {
      alive = false;
      clearTimeout(timer);
      ctrl?.abort();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [base, key, pollMs, feeds]);

  const clockOffsetMs = useMemo(() => {
    const m = data?.meta.vehicles;
    return m && 'mock' in m && m.mock && m.feedTs ? m.feedTs - m.fetchedAt : 0;
  }, [data]);

  const now = useNow(clockOffsetMs, 5000);
  const { status, ageSec } = realtimeStatus({ configured: !!base, data, hasError: !!error, now });
  const index = useMemo(() => (data ? indexRealtime(data) : undefined), [data]);

  return { data, index: usable(status) ? index : undefined, status, ageSec, error, clockOffsetMs };
}
