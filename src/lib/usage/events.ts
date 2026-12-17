// Pure helpers for anonymous usage counting (Phase 10B, plan.md §5.4).
// No ids of any kind: an event is a name, a local day/hour, an optional
// route_id, and coarse context (platform, installed or not, app version,
// admin device).

import {
  ROUTE_EVENTS,
  validateUsageEvent,
  type UsageEvent,
  type UsageEventName,
  type UsagePlatform,
} from '@/data/usageEvents';
import { addDaysYmd, localParts, weekdayOfYmd } from '@/lib/time';
import type { AppMode, UsageState } from '@/types';

export type UsageContext = {
  platform: UsagePlatform;
  standalone: boolean;
  appVersion: string;
  admin: boolean;
};

/** A return from the background after this long counts as a new app_open. */
export const REOPEN_AFTER_MS = 30 * 60_000;
/** Queued events older than this are dropped (the server refuses them anyway). */
export const MAX_QUEUE_AGE_DAYS = 7;

const dashed = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

/** ISO-8601 week of a local calendar date ('YYYYMMDD'), e.g. '2026-W51'. */
export function isoWeekOf(ymd: string): string {
  const dow = (weekdayOfYmd(ymd) + 6) % 7; // Monday = 0
  const thursday = addDaysYmd(ymd, 3 - dow); // the week's Thursday decides its year
  const year = thursday.slice(0, 4);
  const jan1 = `${year}0101`;
  let days = 0;
  for (let d = jan1; d < thursday; d = addDaysYmd(d, 1)) days++;
  return `${year}-W${String(Math.floor(days / 7) + 1).padStart(2, '0')}`;
}

/** Local (Vancouver) day/hour and period keys of an instant. */
export function usagePeriods(at: number) {
  const { ymd, secOfDay } = localParts(at);
  return {
    day: dashed(ymd),
    hour: Math.floor(secOfDay / 3600),
    week: isoWeekOf(ymd),
    month: dashed(ymd).slice(0, 7),
  };
}

/**
 * A single counter increment, validated. Returns null for anything that
 * isn't allowed (an unknown name, a route on a non-route event, a stop id
 * passed as a route, …), so nothing invalid ever reaches the queue.
 */
export function makeUsageEvent(
  name: UsageEventName,
  at: number,
  ctx: UsageContext,
  routeId?: string,
): UsageEvent | null {
  const { day, hour } = usagePeriods(at);
  const ev: Record<string, unknown> = {
    e: name,
    d: day,
    h: hour,
    p: ctx.platform,
    s: ctx.standalone,
    v: ctx.appVersion,
    a: ctx.admin,
    n: 1,
  };
  if (ROUTE_EVENTS.has(name)) ev.r = routeId;
  return validateUsageEvent(ev);
}

/** Identical events in the same hour share a key and merge into one count. */
export function usageKey(ev: UsageEvent): string {
  return [ev.e, ev.d, ev.h, ev.r ?? '', ev.p, ev.s ? 1 : 0, ev.v, ev.a ? 1 : 0].join('|');
}

/**
 * The once-per-period events due at `at`: first_open (ever), active_day /
 * active_week / active_month, and the guest/account split once a day (only
 * once a mode has been chosen). Returns the events and the state patch that
 * marks them as counted.
 */
export function periodEvents(
  state: UsageState | undefined,
  at: number,
  mode: AppMode | undefined,
): { names: UsageEventName[]; patch: Partial<UsageState> } {
  const { day, week, month } = usagePeriods(at);
  const names: UsageEventName[] = [];
  const patch: Partial<UsageState> = {};
  if (!state?.firstOpenSent) {
    names.push('first_open');
    patch.firstOpenSent = true;
  }
  if (state?.day !== day) {
    names.push('active_day');
    patch.day = day;
  }
  if (state?.week !== week) {
    names.push('active_week');
    patch.week = week;
  }
  if (state?.month !== month) {
    names.push('active_month');
    patch.month = month;
  }
  if (mode && state?.modeDay !== day) {
    names.push(mode === 'account' ? 'mode_account' : 'mode_guest');
    patch.modeDay = day;
  }
  return { names, patch };
}

/** Coarse platform from the user agent. Nothing finer is kept. */
export function detectPlatform(userAgent: string, maxTouchPoints = 0): UsagePlatform {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(userAgent)) return 'android';
  if (/Mobi|Tablet|CrOS/.test(userAgent)) return 'other';
  if (/Windows|Macintosh|Linux|X11/.test(userAgent)) return 'desktop';
  return 'other';
}

/** The browser asks sites not to track (Global Privacy Control or Do Not Track). */
export function browserOptsOut(nav: { globalPrivacyControl?: boolean; doNotTrack?: string | null }): boolean {
  return nav.globalPrivacyControl === true || nav.doNotTrack === '1' || nav.doNotTrack === 'yes';
}

/** True if a queued event is too old to send. */
export function isStale(ev: UsageEvent, now: number): boolean {
  const today = usagePeriods(now).day.replace(/-/g, '');
  return ev.d.replace(/-/g, '') < addDaysYmd(today, -MAX_QUEUE_AGE_DAYS);
}
