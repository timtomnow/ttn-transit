import type { Departure } from '@/types';
import { addDaysYmd, hhmmToSec, localParts, localToMs, TRANSIT_TZ, weekdayOfYmd } from '@/lib/time';

export type DepartureAnchor = {
  /** Unix ms to centre the trip view on. */
  at: number;
  /** Local date the anchor falls on. */
  ymd: string;
  /** Anchor is today (vs a later matching weekday). */
  isToday: boolean;
};

/**
 * Where a saved trip's "When" points (plan.md §8 #5).
 * - 'now': right now.
 * - 'fixed': the next matching weekday at HH:MM. Today still counts until
 *   `windowMin` after the set time (default 30), because a late bus may still
 *   be coming.
 */
export function departureAnchor(departure: Departure, now: number, tz = TRANSIT_TZ): DepartureAnchor {
  const today = localParts(now, tz).ymd;
  if (departure.kind === 'now') return { at: now, ymd: today, isToday: true };

  const sec = hhmmToSec(departure.time);
  const grace = (departure.windowMin ?? 30) * 60_000;
  const days = departure.days.length ? departure.days : [0, 1, 2, 3, 4, 5, 6];
  for (let k = 0; k <= 7; k++) {
    const ymd = addDaysYmd(today, k);
    if (!days.includes(weekdayOfYmd(ymd))) continue;
    const at = localToMs(ymd, sec, tz);
    if (k === 0 && now > at + grace) continue;
    return { at, ymd, isToday: k === 0 };
  }
  // Unreachable while days is non-empty; fall back to now.
  return { at: now, ymd: today, isToday: true };
}
