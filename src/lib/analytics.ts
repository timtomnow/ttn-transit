// Anonymous usage counters, client side (Phase 10B, plan.md §5.4).
//
//   track('route_viewed', { routeId })   count something (fire and forget)
//   noteAppOpen(mode) / noteActive(mode) app opens + once-per-period events
//   flushUsage()                          send queued counts in batches
//
// Counts are queued in Dexie (works offline) and sent to the Worker's
// POST /ev, which forwards them without the IP. Nothing is counted or sent:
//   - in `npm run dev`, or with no Worker URL configured
//   - when Settings → "Share anonymous usage counts" is off
//   - when the browser sends Global Privacy Control or Do Not Track
// Events carry no ids of any kind (see src/data/usageEvents.ts).

import { MAX_BATCH, USAGE_SCHEMA_VERSION, type UsageBatch, type UsageEventName } from '@/data/usageEvents';
import { getSettings } from '@/db/repo';
import { ackUsage, dropUsage, enqueueUsage, getUsageState, peekUsage, updateUsageState } from '@/db/usage';
import { realtimeBaseUrl } from '@/lib/realtime/client';
import {
  browserOptsOut,
  detectPlatform,
  isStale,
  makeUsageEvent,
  periodEvents,
  type UsageContext,
} from '@/lib/usage/events';
import type { AppMode } from '@/types';

type NavLike = {
  userAgent: string;
  maxTouchPoints?: number;
  onLine?: boolean;
  globalPrivacyControl?: boolean;
  doNotTrack?: string | null;
};

type Config = {
  /** The build allows counting (production build with a Worker URL). */
  allowed: boolean;
  base?: string;
  appVersion: string;
  now: () => number;
  nav: () => NavLike;
  standalone: () => boolean;
  fetch: typeof fetch;
};

const base = realtimeBaseUrl();
let cfg: Config = {
  allowed: !import.meta.env.DEV && !!base,
  base,
  appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0',
  now: () => Date.now(),
  nav: () => (typeof navigator === 'undefined' ? { userAgent: '' } : (navigator as NavLike)),
  standalone: () =>
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as { standalone?: boolean }).standalone === true),
  fetch: (...args) => fetch(...args),
};

/** Tests only: replace parts of the environment. */
export function configureAnalyticsForTests(patch: Partial<Config>): void {
  cfg = { ...cfg, ...patch };
}

/** Why counting is off on this device, or null if it's on. */
export async function usageBlockedReason(): Promise<'build' | 'browser' | 'setting' | null> {
  if (!cfg.allowed || !cfg.base) return 'build';
  if (browserOptsOut(cfg.nav())) return 'browser';
  if ((await getSettings()).shareUsage === false) return 'setting';
  return null;
}

/** Whether the browser itself asks not to be tracked (shown in Settings). */
export function browserBlocksUsage(): boolean {
  return browserOptsOut(cfg.nav());
}

async function context(): Promise<UsageContext> {
  const nav = cfg.nav();
  return {
    platform: detectPlatform(nav.userAgent, nav.maxTouchPoints ?? 0),
    standalone: cfg.standalone(),
    appVersion: cfg.appVersion,
    admin: (await getUsageState()).adminDevice === true,
  };
}

async function record(names: { name: UsageEventName; routeId?: string }[]): Promise<void> {
  if (!names.length || (await usageBlockedReason())) return;
  const ctx = await context();
  const at = cfg.now();
  const events = names
    .map(({ name, routeId }) => makeUsageEvent(name, at, ctx, routeId))
    .filter((e) => e !== null);
  await enqueueUsage(events);
  scheduleFlush();
}

/**
 * Count something. Route events take a route_id (never a stop id: a value
 * without a letter is refused). Never throws.
 */
export function track(name: UsageEventName, opts: { routeId?: string } = {}): Promise<void> {
  return record([{ name, routeId: opts.routeId }]).catch(() => {});
}

/** Count one event per route (e.g. trip_route_viewed for each route of a trip). */
export function trackRoutes(name: UsageEventName, routeIds: readonly string[]): Promise<void> {
  return record([...new Set(routeIds)].map((routeId) => ({ name, routeId }))).catch(() => {});
}

/** first_open / active_day|week|month / guest-vs-account, each once per period. */
export async function noteActive(mode: AppMode | undefined): Promise<void> {
  try {
    if (await usageBlockedReason()) return;
    const { names, patch } = periodEvents(await getUsageState(), cfg.now(), mode);
    if (!names.length) return;
    await updateUsageState(patch);
    await record(names.map((name) => ({ name })));
  } catch {
    // Counting must never break the app.
  }
}

/** A cold start, or a return after REOPEN_AFTER_MS in the background. */
export async function noteAppOpen(mode: AppMode | undefined): Promise<void> {
  await track('app_open');
  await noteActive(mode);
}

// ───────── Sending ─────────

let flushTimer: ReturnType<typeof setTimeout> | undefined;
let flushing: Promise<void> | null = null;

/** Send soon (debounced), so a burst of events goes in one request. */
export function scheduleFlush(ms = 10_000): void {
  if (typeof setTimeout === 'undefined') return;
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => void flushUsage(), ms);
}

/**
 * Send everything queued, in batches of MAX_BATCH. On a network or server
 * error the queue stays for next time. `keepalive` lets the last batch go
 * out while the page is being hidden.
 */
export function flushUsage(): Promise<void> {
  flushing ??= doFlush().finally(() => {
    flushing = null;
  });
  return flushing;
}

async function doFlush(): Promise<void> {
  try {
    if (await usageBlockedReason()) return;
    if (cfg.nav().onLine === false) return;
    for (let round = 0; round < 10; round++) {
      const batch = await peekUsage(MAX_BATCH);
      if (!batch.length) return;
      const stale = batch.filter((ev) => isStale(ev, cfg.now()));
      if (stale.length) {
        await dropUsage(stale.map((ev) => ev.key));
        continue;
      }
      const body: UsageBatch = {
        v: USAGE_SCHEMA_VERSION,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        events: batch.map(({ key, ...ev }) => ev),
      };
      const res = await cfg.fetch(`${cfg.base}/ev`, {
        method: 'POST',
        // text/plain is a "simple" request: no CORS preflight round trip.
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(body),
        keepalive: true,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      // 4xx (other than 429) means the batch will never be accepted: drop it.
      const done = res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429);
      if (!done) return;
      await ackUsage(batch);
    }
  } catch {
    // Offline or the Worker is down: try again later.
  }
}
