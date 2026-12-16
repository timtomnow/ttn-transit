// The create-trip wizard's draft (plan.md Phase 7): what it holds, how it's
// kept in the URL (so a refresh or Back never loses progress), how it's
// checked, and how it becomes a SavedTrip. Pure.
//
// Like all user data, a draft holds only stable ids: route_id and stop_id.

import type { RouteFile, RouteInfo, StopInfo } from '@/data/types';
import type { Departure, SavedTrip, TripLeg } from '@/types';
import { legSpanOnPattern } from '@/lib/schedule';

export const WIZARD_STEPS = ['routes', 'stops', 'when', 'preview'] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export type TripDraft = {
  routeIds: string[];
  board?: string;
  alight?: string;
  when: 'now' | 'fixed';
  /** 'HH:MM', 24 h, used when `when` is 'fixed'. */
  time: string;
  /** 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** Undefined = use the automatic name. */
  name?: string;
};

export const WEEKDAYS_MON_FRI = [1, 2, 3, 4, 5];

export const EMPTY_DRAFT: TripDraft = { routeIds: [], when: 'now', time: '08:00', days: WEEKDAYS_MON_FRI };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Read a draft (and step) from URL search params. Unknown or bad values fall back to defaults. */
export function draftFromParams(p: URLSearchParams): { draft: TripDraft; step: WizardStep } {
  const list = (k: string) => (p.get(k) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const time = p.get('time') ?? '';
  const days = [...new Set((p.get('days') ?? '').split('').map(Number))].filter((d) => d >= 0 && d <= 6).sort();
  const step = p.get('step') as WizardStep | null;
  return {
    draft: {
      routeIds: [...new Set(list('routes'))],
      board: p.get('board') || undefined,
      alight: p.get('alight') || undefined,
      when: p.get('when') === 'fixed' ? 'fixed' : 'now',
      time: TIME.test(time) ? time : EMPTY_DRAFT.time,
      days: p.has('days') ? days : EMPTY_DRAFT.days,
      name: p.has('name') ? (p.get('name') ?? '') : undefined,
    },
    step: step && WIZARD_STEPS.includes(step) ? step : 'routes',
  };
}

/** Write a draft (and step) as URL search params. Defaults are left out to keep URLs short. */
export function draftToParams(d: TripDraft, step: WizardStep): URLSearchParams {
  const p = new URLSearchParams();
  if (step !== 'routes') p.set('step', step);
  if (d.routeIds.length) p.set('routes', d.routeIds.join(','));
  if (d.board) p.set('board', d.board);
  if (d.alight) p.set('alight', d.alight);
  if (d.when === 'fixed') p.set('when', 'fixed');
  if (d.time !== EMPTY_DRAFT.time) p.set('time', d.time);
  if (d.days.join('') !== EMPTY_DRAFT.days.join('')) p.set('days', d.days.join(''));
  if (d.name !== undefined) p.set('name', d.name);
  return p;
}

/** A saved trip as a draft, for editing. */
export function draftFromTrip(t: SavedTrip): TripDraft {
  const leg = t.legs[0];
  const stopId = (c: TripLeg['board'] | undefined) => (c?.kind === 'stop' ? c.stopId : undefined);
  return {
    routeIds: [...(leg?.routeIds ?? [])],
    board: stopId(leg?.board),
    alight: stopId(leg?.alight),
    when: t.departure.kind,
    time: t.departure.kind === 'fixed' ? t.departure.time : EMPTY_DRAFT.time,
    days: t.departure.kind === 'fixed' ? [...t.departure.days] : EMPTY_DRAFT.days,
    name: t.name,
  };
}

/** The selected routes that really go from `board` to `alight` (in that order) on some pattern. */
export function connectingRoutes(files: readonly RouteFile[], board: string, alight: string): string[] {
  const leg = { board: { kind: 'stop', stopId: board }, alight: { kind: 'stop', stopId: alight } } as const;
  return files.filter((f) => f.patterns.some((p) => legSpanOnPattern(p, leg))).map((f) => f.routeId);
}

/** Stops on these routes where you can get on (not only ever the last stop). */
export function boardableStops(files: readonly RouteFile[]): Set<string> {
  const out = new Set<string>();
  for (const f of files) for (const p of f.patterns) p.stopIds.slice(0, -1).forEach((s) => out.add(s));
  return out;
}

/**
 * After the route selection changes, keep the chosen stops only while they
 * still make sense: board must be boardable on some selected route, alight
 * reachable from it.
 */
export function pruneStops(d: TripDraft, files: readonly RouteFile[]): TripDraft {
  const selected = files.filter((f) => d.routeIds.includes(f.routeId));
  const board = d.board && boardableStops(selected).has(d.board) ? d.board : undefined;
  const alight = board && d.alight && connectingRoutes(selected, board, d.alight).length ? d.alight : undefined;
  return board === d.board && alight === d.alight ? d : { ...d, board, alight };
}

export type DraftCheck = {
  /** Problems per step; empty = that step is complete. */
  routes: string[];
  stops: string[];
  when: string[];
  /** Routes that will be saved (the selected ones that connect the stops). */
  connecting: string[];
  /** Selected routes left out because they don't connect the stops. */
  dropped: string[];
  canSave: boolean;
};

/** Is the draft complete and possible? `files` = the selected routes' files. */
export function checkDraft(d: TripDraft, files: readonly RouteFile[]): DraftCheck {
  const routes = d.routeIds.length ? [] : ['Pick at least one route.'];
  const selected = files.filter((f) => d.routeIds.includes(f.routeId));
  const connecting = d.board && d.alight ? connectingRoutes(selected, d.board, d.alight) : [];
  const stops: string[] = [];
  if (!d.board) stops.push('Pick where you get on.');
  else if (!d.alight) stops.push('Pick where you get off.');
  else if (d.board === d.alight) stops.push('Get-on and get-off stops must be different.');
  else if (!connecting.length) stops.push('None of these routes goes from that stop to that one.');
  const when =
    d.when === 'fixed' && !TIME.test(d.time)
      ? ['Pick a time.']
      : d.when === 'fixed' && !d.days.length
        ? ['Pick at least one day.']
        : [];
  return {
    routes,
    stops,
    when,
    connecting,
    dropped: d.board && d.alight ? d.routeIds.filter((id) => !connecting.includes(id)) : [],
    canSave: !routes.length && !stops.length && !when.length && connecting.length > 0,
  };
}

/**
 * A short label for trip names:
 * - 'Bay A at Country Club Exch' → 'Country Club'
 * - 'Jingle Pot Rd at Sarum Rise Way' → 'Sarum Rise Way' (the cross street
 *   tells stops on one road apart)
 * - anything else as it is ('6900 Blk Island Hwy N').
 */
export function shortStopName(name: string): string {
  const exch = /^Bay [A-Z0-9]+ at (.+?)\s+(Exch|Exchange)$/i.exec(name);
  if (exch) return exch[1].trim();
  const at = name.lastIndexOf(' at ');
  return at > 0 ? name.slice(at + 4).trim() : name.trim();
}

/** '5/15 · Country Club → VIU' (route order follows `routes`). */
export function autoTripName(
  routeIds: readonly string[],
  routes: ReadonlyMap<string, RouteInfo>,
  board?: StopInfo,
  alight?: StopInfo,
): string {
  const nums = routeIds.map((id) => routes.get(id)?.short ?? id).join('/');
  if (!board || !alight) return nums || 'New trip';
  return `${nums} · ${shortStopName(board.name)} → ${shortStopName(alight.name)}`;
}

export function draftDeparture(d: TripDraft): Departure {
  return d.when === 'fixed' ? { kind: 'fixed', time: d.time, days: [...d.days].sort() } : { kind: 'now' };
}

/** The trip to save. Only the routes that connect the stops are kept. */
export function draftToTrip(
  d: TripDraft,
  check: DraftCheck,
  autoName: string,
): Pick<SavedTrip, 'name' | 'legs' | 'departure'> {
  if (!check.canSave || !d.board || !d.alight) throw new Error('Draft is not complete');
  return {
    name: d.name?.trim() || autoName,
    legs: [
      {
        routeIds: d.routeIds.filter((id) => check.connecting.includes(id)),
        board: { kind: 'stop', stopId: d.board },
        alight: { kind: 'stop', stopId: d.alight },
      },
    ],
    departure: draftDeparture(d),
  };
}

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** 'Mon–Fri', 'Every day', 'Weekends', or 'Mon, Wed, Fri'. */
export function formatDays(days: readonly number[]): string {
  const s = [...new Set(days)].sort().join('');
  if (s === '0123456') return 'Every day';
  if (s === '12345') return 'Mon–Fri';
  if (s === '06') return 'Weekends';
  return [...new Set(days)]
    .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)) // Monday first
    .map((d) => DAY_SHORT[d])
    .join(', ');
}
