// Admin dashboard maths over the anonymous counters (Phase 10B). Pure: the
// rows come from admin_usage (supabase/migrations/0002_usage.sql), summed
// per local day.

import type { UsageEventName, UsagePlatform } from '@/data/usageEvents';
import { addDaysYmd, weekdayOfYmd } from '@/lib/time';

export type UsageRow = {
  /** Local day, YYYY-MM-DD. */
  day: string;
  event: UsageEventName;
  /** '' when the event has no route. */
  routeId: string;
  platform: UsagePlatform;
  standalone: boolean;
  appVersion: string;
  count: number;
};

export type Grain = 'day' | 'week' | 'month';

const compact = (d: string) => d.replace(/-/g, '');
const dashed = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

/** The bucket a day falls in: the day itself, its week's Monday, or the month's 1st. */
export function bucketOf(day: string, grain: Grain): string {
  if (grain === 'day') return day;
  if (grain === 'month') return `${day.slice(0, 7)}-01`;
  const ymd = compact(day);
  return dashed(addDaysYmd(ymd, -((weekdayOfYmd(ymd) + 6) % 7)));
}

/** Every bucket from `from` to `to` (inclusive), so empty periods show as 0. */
export function bucketsBetween(from: string, to: string, grain: Grain): string[] {
  const out: string[] = [];
  let cur = bucketOf(from, grain);
  const last = bucketOf(to, grain);
  while (cur <= last && out.length < 2000) {
    out.push(cur);
    if (grain === 'day') cur = dashed(addDaysYmd(compact(cur), 1));
    else if (grain === 'week') cur = dashed(addDaysYmd(compact(cur), 7));
    else {
      const [y, m] = cur.split('-').map(Number);
      cur = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    }
  }
  return out;
}

export type Point = { bucket: string; value: number };

/** One event's count per bucket, with empty buckets filled in. */
export function seriesOf(rows: readonly UsageRow[], event: UsageEventName, grain: Grain, from: string, to: string): Point[] {
  const sums = new Map<string, number>();
  for (const r of rows) {
    if (r.event !== event) continue;
    const b = bucketOf(r.day, grain);
    sums.set(b, (sums.get(b) ?? 0) + r.count);
  }
  return bucketsBetween(from, to, grain).map((bucket) => ({ bucket, value: sums.get(bucket) ?? 0 }));
}

/** Total of each event over the whole range. */
export function totals(rows: readonly UsageRow[]): Partial<Record<UsageEventName, number>> {
  const out: Partial<Record<UsageEventName, number>> = {};
  for (const r of rows) out[r.event] = (out[r.event] ?? 0) + r.count;
  return out;
}

/**
 * Active users per period for a grain: active_day per day, active_week per
 * week, active_month per month (each device counts once per period).
 */
export const ACTIVE_EVENT: Record<Grain, UsageEventName> = {
  day: 'active_day',
  week: 'active_week',
  month: 'active_month',
};

export type Share = { key: string; value: number };

/** Counts of one or more events split by a dimension, largest first. */
export function splitBy(
  rows: readonly UsageRow[],
  events: readonly UsageEventName[],
  dim: (r: UsageRow) => string,
  limit = Infinity,
): Share[] {
  const sums = new Map<string, number>();
  for (const r of rows) {
    if (!events.includes(r.event)) continue;
    const k = dim(r);
    sums.set(k, (sums.get(k) ?? 0) + r.count);
  }
  return [...sums]
    .map(([key, value]) => ({ key, value }))
    .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key))
    .slice(0, limit);
}

export const topRoutes = (rows: readonly UsageRow[], event: UsageEventName, limit = 10) =>
  splitBy(rows.filter((r) => r.routeId), [event], (r) => r.routeId, limit);

/** a ÷ b, or null when b is 0. */
export const ratio = (a = 0, b = 0): number | null => (b > 0 ? a / b : null);

/** The headline numbers for the range. */
export function headline(rows: readonly UsageRow[]) {
  const t = totals(rows);
  const days = new Set(rows.filter((r) => r.event === 'active_day').map((r) => r.day)).size;
  return {
    installs: t.first_open ?? 0,
    opens: t.app_open ?? 0,
    /** Average daily users over days that had any. */
    avgDailyUsers: ratio(t.active_day, days),
    opensPerActiveDay: ratio(t.app_open, t.active_day),
    tripsCreated: t.trip_created ?? 0,
    tripsDeleted: t.trip_deleted ?? 0,
    wizardStarted: t.wizard_started ?? 0,
    wizardCompleted: t.wizard_completed ?? 0,
    wizardRate: ratio(t.wizard_completed, t.wizard_started),
    guestDays: t.mode_guest ?? 0,
    accountDays: t.mode_account ?? 0,
  };
}
