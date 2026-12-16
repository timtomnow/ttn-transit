// Display formatting. Always goes through lib/time (which pins BC's
// permanent-PDT offset) and never through Intl's own America/Vancouver.

import { localParts } from './time';

/** e.g. '8:05 am', '12:30 pm'. Nanaimo local time. */
export function formatClock(ms: number): string {
  const { secOfDay } = localParts(ms);
  const h = Math.floor(secOfDay / 3600) % 24;
  const m = Math.floor((secOfDay % 3600) / 60);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** Countdown for the next hour ('Now', '4 min'), then a clock time. */
export function formatEta(at: number, now: number): string {
  const diff = at - now;
  if (diff < 45_000) return 'Now';
  const min = Math.round(diff / 60_000);
  return min < 60 ? `${min} min` : formatClock(at);
}

/** '2 min late', '1 min early', 'On time' (within a minute). */
export function formatDelay(sec: number): string {
  if (Math.abs(sec) < 60) return 'On time';
  const m = Math.round(Math.abs(sec) / 60);
  return `${m} min ${sec > 0 ? 'late' : 'early'}`;
}

/** '12 s ago', '3 min ago'. */
export function formatAge(sec: number): string {
  if (sec < 60) return `${sec} s ago`;
  if (sec < 3600) return `${Math.round(sec / 60)} min ago`;
  return `${Math.round(sec / 3600)} h ago`;
}
