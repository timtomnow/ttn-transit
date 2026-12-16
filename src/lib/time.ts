// Time helpers. Pure, `Intl`-based, no timezone library.
//
// Conventions (CLAUDE.md):
// - A *service day* is a 'YYYYMMDD' string. Schedule times are seconds since
//   the service day's start and may exceed 86 400 (GTFS allows "24:05:00").
// - Absolute instants are unix-ms numbers. Turn them into Date/strings only at
//   the view layer.
// - The timezone is always America/Vancouver (the feed's agency_timezone).

export const TRANSIT_TZ = 'America/Vancouver';

const DAY_MS = 86_400_000;

/**
 * BC moved to permanent Pacific Daylight Time (UTC−7): clocks sprang forward
 * on 2026-03-08 and did NOT fall back on 2026-11-01. tz database 2026e and
 * later knows this. Older tz data (e.g. Node 25.9's 2026a, phones not yet
 * updated) wrongly switches Vancouver to UTC−8 at the would-be fall-back
 * instant, which would put every bus an hour off. From that instant on we pin
 * Vancouver to a fixed UTC−7 zone instead of trusting the device. BC Transit's
 * own realtime feed confirms UTC−7 in December 2026 (see time.test.ts).
 * If BC's rules change again, update this (tests compare against the feed).
 */
export const BC_PERMANENT_PDT_FROM = Date.UTC(2026, 10, 1, 9); // 2026-11-01 02:00 PDT

/** The zone to format with: fixed UTC−7 for Vancouver after the change. */
function effectiveZone(ms: number, tz: string): string {
  // 'Etc/GMT+7' is UTC−7 (POSIX sign convention: the sign is inverted).
  return tz === TRANSIT_TZ && ms >= BC_PERMANENT_PDT_FROM ? 'Etc/GMT+7' : tz;
}

// ───────── calendar dates ('YYYYMMDD') ─────────

function ymdToUtcMs(ymd: string): number {
  return Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8));
}

function utcMsToYmd(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
}

export function addDaysYmd(ymd: string, days: number): string {
  return utcMsToYmd(ymdToUtcMs(ymd) + days * DAY_MS);
}

/** Whole days from `a` to `b` (positive if b is later). */
export function daysBetweenYmd(a: string, b: string): number {
  return Math.round((ymdToUtcMs(b) - ymdToUtcMs(a)) / DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOfYmd(ymd: string): number {
  return new Date(ymdToUtcMs(ymd)).getUTCDay();
}

/** 'YYYYMMDD' → e.g. 'Jan 2, 2027'. A calendar date, so no timezone shift. */
export function formatYmd(ymd: string, opts: Intl.DateTimeFormatOptions = {}): string {
  if (!/^\d{8}$/.test(ymd)) return ymd;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...opts,
  }).format(new Date(ymdToUtcMs(ymd)));
}

// ───────── timezone maths ─────────

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

export type LocalParts = {
  ymd: string;
  /** Seconds since local wall-clock midnight. */
  secOfDay: number;
  weekday: number;
};

/** Wall-clock date/time of an instant in `tz`. */
export function localParts(ms: number, tz = TRANSIT_TZ): LocalParts {
  const p: Record<string, string> = {};
  for (const { type, value } of partsFormatter(effectiveZone(ms, tz)).formatToParts(new Date(ms))) {
    p[type] = value;
  }
  const ymd = `${p.year}${p.month}${p.day}`;
  return {
    ymd,
    secOfDay: +p.hour * 3600 + +p.minute * 60 + +p.second,
    weekday: weekdayOfYmd(ymd),
  };
}

/** Offset of `tz` from UTC at an instant, in ms (e.g. −8 h for PST). */
export function tzOffsetMs(ms: number, tz = TRANSIT_TZ): number {
  const { ymd, secOfDay } = localParts(ms, tz);
  const asUtc = ymdToUtcMs(ymd) + secOfDay * 1000;
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * Instant of a local wall-clock time. In the spring-forward gap (e.g. 02:30
 * that doesn't exist) it lands one hour later, as clocks do. In the fall-back
 * overlap (01:30 happens twice) it picks the first occurrence.
 */
export function localToMs(ymd: string, secOfDay: number, tz = TRANSIT_TZ): number {
  const guess = ymdToUtcMs(ymd) + secOfDay * 1000;
  const c1 = guess - tzOffsetMs(guess, tz);
  const c2 = guess - tzOffsetMs(c1, tz);
  const matches = (t: number) => {
    const p = localParts(t, tz);
    // secOfDay may be ≥ 24 h; compare against the normalised wall clock.
    const want = localParts(ymdToUtcMs(ymd) + secOfDay * 1000, 'UTC');
    return p.ymd === want.ymd && p.secOfDay === want.secOfDay;
  };
  const ok = [c1, c2].filter(matches);
  if (ok.length) return Math.min(...ok);
  return Math.max(c1, c2); // in the gap: move forward
}

/**
 * Start of a GTFS service day: "noon minus 12h" local time, per the GTFS spec.
 * This is midnight on normal days. On DST-change days it keeps times after the
 * change on the correct wall clock (e.g. 08:00:00 is 8 am PDT on spring-forward
 * Sunday). Noon is never inside a DST transition.
 */
export function serviceDayStartMs(ymd: string, tz = TRANSIT_TZ): number {
  return localToMs(ymd, 12 * 3600, tz) - 12 * 3600 * 1000;
}

/** Absolute instant of a GTFS time (seconds, may exceed 24 h) on a service day. */
export function gtfsTimeToMs(ymd: string, sec: number, tz = TRANSIT_TZ): number {
  return serviceDayStartMs(ymd, tz) + sec * 1000;
}

/** 'HH:MM' → seconds since midnight. */
export function hhmmToSec(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) throw new Error(`Bad time "${hhmm}" (expected HH:MM)`);
  return +m[1] * 3600 + +m[2] * 60;
}
