// Display formatting. Always goes through lib/time (which pins BC's
// permanent-PDT offset) and never through Intl's own America/Vancouver.

import { addDaysYmd, localParts } from './time';

/** e.g. '8:05 am', '12:30 pm'. Nanaimo local time. */
export function formatClock(ms: number): string {
  const { secOfDay } = localParts(ms);
  const h = Math.floor(secOfDay / 3600) % 24;
  const m = Math.floor((secOfDay % 3600) / 60);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** A wall-clock 'HH:MM' (24 h) as '8:15 am'. No date or time zone involved. */
export function formatHhmm(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Countdown for the next hour ('Now', '4 min'), then a clock time, with the
 * day when it isn't today ('Tomorrow 6:05 am', 'Sat 6:05 am').
 */
export function formatEta(at: number, now: number): string {
  const diff = at - now;
  if (diff < 45_000) return 'Now';
  const min = Math.round(diff / 60_000);
  if (min < 60) return `${min} min`;
  const day = formatDay(at, now);
  return day === 'Today' ? formatClock(at) : `${day} ${formatClock(at)}`;
}

/** 'Today', 'Tomorrow', or a weekday ('Sat'), Nanaimo local date. */
export function formatDay(at: number, now: number): string {
  const a = localParts(at);
  const n = localParts(now);
  if (a.ymd === n.ymd) return 'Today';
  return a.ymd === addDaysYmd(n.ymd, 1) ? 'Tomorrow' : WEEKDAYS[a.weekday];
}

/** True when formatEta gave a countdown (so a clock time is worth showing too). */
export const isCountdown = (eta: string) => eta === 'Now' || eta.endsWith(' min');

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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * One spoken sentence for a bus time, for screen readers (the screen shows
 * the same facts as separate badges and numbers), e.g.
 * "Route 15 to Woodgrove: live, arrives in 4 minutes, at 9:24 am, 2 minutes late."
 * Always says Live or Scheduled.
 */
export function describeArrival(opts: {
  kind: 'live' | 'scheduled' | 'unassigned' | 'nodata' | 'canceled' | 'skipped' | 'passed';
  at: number;
  scheduledAt: number;
  delaySec?: number;
  now: number;
  routeShort?: string;
  headsign?: string;
}): string {
  const { kind, at, scheduledAt, delaySec, now, routeShort, headsign } = opts;
  const who = [routeShort && `Route ${routeShort}`, headsign && `to ${headsign}`].filter(Boolean).join(' ');
  const lead = who ? `${who}: ` : '';
  const clock = formatClock(kind === 'live' ? at : scheduledAt);
  const day = formatDay(at, now);
  const when = day === 'Today' ? `at ${clock}` : `${day === 'Tomorrow' ? 'tomorrow' : `on ${day}`} at ${clock}`;
  if (kind === 'canceled') return `${lead}the ${formatClock(scheduledAt)} bus is canceled.`;
  if (kind === 'skipped') return `${lead}the ${formatClock(scheduledAt)} bus is not stopping here.`;
  if (kind === 'passed') return `${lead}departed ${when}.`;
  const diff = at - now;
  const min = Math.round(diff / 60_000);
  const soon = diff < 45_000 ? 'arriving now, ' : min < 60 ? `arrives in ${plural(min, 'minute')}, ` : '';
  const status = kind === 'live' ? 'live' : kind === 'unassigned' ? 'no bus assigned, scheduled' : 'scheduled';
  let late = '';
  if (kind === 'live' && delaySec !== undefined) {
    const m = Math.round(Math.abs(delaySec) / 60);
    late = Math.abs(delaySec) < 60 ? ', on time' : `, ${plural(m, 'minute')} ${delaySec > 0 ? 'late' : 'early'}`;
  }
  return `${lead}${status}, ${soon}${when}${late}.`;
}
