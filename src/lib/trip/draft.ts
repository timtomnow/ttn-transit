// The create-trip wizard's draft (plan.md Phase 7): what it holds, how it's
// kept in the URL (so a refresh or Back never loses progress), how it's
// checked, and how it becomes a SavedTrip. Pure.
//
// Like all user data, a draft holds only stable ids: route_id and stop_id.

import type { RouteFile, RouteInfo, StopInfo } from '@/data/types';
import type { Departure, SavedTrip, TripLeg } from '@/types';
import { legSpanOnPattern } from '@/lib/schedule';
import { MAX_LEGS, MAX_WALK_M, walkBetween } from './transfer';
import type { DirectionId } from './directions';

export const WIZARD_STEPS = ['routes', 'stops', 'when', 'preview'] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

/** A finished earlier bus of a multi-step trip (Phase 12). */
export type DraftLeg = { routeIds: string[]; board: string; alight: string };

/**
 * The trip being built. `routeIds`/`board`/`alight` are the bus being edited
 * (the last one); `prev` holds the earlier buses of a multi-step trip.
 */
export type TripDraft = {
  prev: DraftLeg[];
  routeIds: string[];
  /**
   * Routes of the bus being edited that are limited to one direction
   * (wizard only, never saved). A route not listed runs either way.
   */
  dirs: Partial<Record<string, DirectionId>>;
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

export const EMPTY_DRAFT: TripDraft = { prev: [], routeIds: [], dirs: {}, when: 'now', time: '08:00', days: WEEKDAYS_MON_FRI };

/** URL form of an earlier bus: 'route,route:board:alight' (ids never contain ':'). */
const legToParam = (l: DraftLeg) => `${l.routeIds.join(',')}:${l.board}:${l.alight}`;
function legFromParam(v: string | null): DraftLeg | null {
  const [routes, board, alight] = (v ?? '').split(':');
  const routeIds = [...new Set((routes ?? '').split(',').map((r) => r.trim()).filter(Boolean))];
  return routeIds.length && board && alight ? { routeIds, board, alight } : null;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * The bus being edited's routes, URL form: '5-NAN,40-NAN@0' ('@0'/'@1' =
 * that direction only). Both directions listed = either way.
 */
function routesFromParam(tokens: readonly string[]): Pick<TripDraft, 'routeIds' | 'dirs'> {
  const routeIds: string[] = [];
  const seen = new Map<string, Set<DirectionId> | 'any'>();
  for (const t of tokens) {
    const [id, d] = t.split('@');
    if (!id) continue;
    if (!routeIds.includes(id)) routeIds.push(id);
    const dir = d === '0' ? 0 : d === '1' ? 1 : undefined;
    const cur = seen.get(id);
    if (dir === undefined || cur === 'any') seen.set(id, 'any');
    else seen.set(id, new Set([...(cur ?? []), dir]));
  }
  const dirs: TripDraft['dirs'] = {};
  for (const [id, v] of seen) if (v !== 'any' && v.size === 1) dirs[id] = [...v][0];
  return { routeIds, dirs };
}

const routesToParam = (d: Pick<TripDraft, 'routeIds' | 'dirs'>) =>
  d.routeIds.map((id) => (d.dirs[id] === undefined ? id : `${id}@${d.dirs[id]}`)).join(',');

/** Read a draft (and step) from URL search params. Unknown or bad values fall back to defaults. */
export function draftFromParams(p: URLSearchParams): { draft: TripDraft; step: WizardStep } {
  const list = (k: string) => (p.get(k) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const time = p.get('time') ?? '';
  const days = [...new Set((p.get('days') ?? '').split('').map(Number))].filter((d) => d >= 0 && d <= 6).sort();
  const step = p.get('step') as WizardStep | null;
  return {
    draft: {
      prev: [p.get('leg1'), p.get('leg2')]
        .map(legFromParam)
        .filter((l): l is DraftLeg => l !== null)
        .slice(0, MAX_LEGS - 1),
      ...routesFromParam(list('routes')),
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
  d.prev.forEach((l, i) => p.set(`leg${i + 1}`, legToParam(l)));
  if (d.routeIds.length) p.set('routes', routesToParam(d));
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
  const leg = t.legs[t.legs.length - 1];
  const stopId = (c: TripLeg['board'] | undefined) => (c?.kind === 'stop' ? c.stopId : undefined);
  return {
    prev: t.legs.slice(0, -1).flatMap((l) => {
      const board = stopId(l.board);
      const alight = stopId(l.alight);
      return board && alight ? [{ routeIds: [...l.routeIds], board, alight }] : [];
    }),
    routeIds: [...(leg?.routeIds ?? [])],
    dirs: {},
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
 * reachable from it. Pass the files with the draft's direction limits
 * applied (`applyDirections`).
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

/** Where the bus being edited starts from: the previous bus's get-off stop (multi-step trips). */
export const transferFrom = (d: TripDraft): string | undefined => d.prev[d.prev.length - 1]?.alight;

/** Can another bus be added after this one? */
export const canAddLeg = (d: TripDraft) => d.prev.length + 1 < MAX_LEGS;

/** "Add another bus": the current bus (its connecting routes only) becomes an earlier one. */
export function addLeg(d: TripDraft, check: DraftCheck): TripDraft {
  if (!d.board || !d.alight || !check.connecting.length || !canAddLeg(d)) return d;
  return {
    ...d,
    prev: [...d.prev, { routeIds: check.connecting, board: d.board, alight: d.alight }],
    routeIds: [],
    dirs: {},
    board: undefined,
    alight: undefined,
  };
}

/** "Remove this bus": drop the bus being edited and go back to editing the previous one. */
export function removeLeg(d: TripDraft): TripDraft {
  const last = d.prev[d.prev.length - 1];
  if (!last) return d;
  return { ...d, prev: d.prev.slice(0, -1), routeIds: last.routeIds, dirs: {}, board: last.board, alight: last.alight };
}

/**
 * Is the draft complete and possible? `files` = the selected routes' files.
 * With earlier buses, `stops` checks the change is within walking distance.
 */
export function checkDraft(
  d: TripDraft,
  files: readonly RouteFile[],
  stopsById?: ReadonlyMap<string, Pick<StopInfo, 'id' | 'lat' | 'lon'>>,
): DraftCheck {
  const checkStops = stopsById;
  const routes = d.routeIds.length ? [] : ['Pick at least one route.'];
  const selected = files.filter((f) => d.routeIds.includes(f.routeId));
  const connecting = d.board && d.alight ? connectingRoutes(selected, d.board, d.alight) : [];
  const stops: string[] = [];
  if (!d.board) stops.push('Pick where you get on.');
  else if (!d.alight) stops.push('Pick where you get off.');
  else if (d.board === d.alight) stops.push('Get-on and get-off stops must be different.');
  else if (!connecting.length) stops.push('None of these routes goes from that stop to that one.');
  const from = transferFrom(d);
  if (from && d.board && checkStops) {
    const walk = walkBetween(from, d.board, checkStops);
    if (walk && walk.meters > MAX_WALK_M) stops.unshift('Pick a stop within 1 km of where you got off.');
  }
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

/**
 * '5/15 · Country Club → VIU' (route order follows `routes`). Multi-step
 * trips list each bus: '15 › 40 · Country Club → VIU' (pass the earlier
 * buses' routes as `prevRouteIds`; `board` is the first bus's stop).
 */
export function autoTripName(
  routeIds: readonly string[],
  routes: ReadonlyMap<string, RouteInfo>,
  board?: StopInfo,
  alight?: StopInfo,
  prevRouteIds: readonly (readonly string[])[] = [],
): string {
  const nums = [...prevRouteIds, routeIds]
    .filter((ids) => ids.length)
    .map((ids) => ids.map((id) => routes.get(id)?.short ?? id).join('/'))
    .join(' › ');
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
  const stop = (stopId: string) => ({ kind: 'stop' as const, stopId });
  return {
    name: d.name?.trim() || autoName,
    legs: [
      ...d.prev.map((l) => ({ routeIds: [...l.routeIds], board: stop(l.board), alight: stop(l.alight) })),
      {
        routeIds: d.routeIds.filter((id) => check.connecting.includes(id)),
        board: stop(d.board),
        alight: stop(d.alight),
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
