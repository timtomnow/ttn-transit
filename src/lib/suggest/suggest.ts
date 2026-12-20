// "Trip by location" (Phase 15): which buses get you from A to B, worked out
// on the device from the timetable. Pure.
//
// - A and B are points (your location, a place, a street, a stop). Any stop
//   within ACCESS_RADIUS_M (straight line) of them can start or end the trip;
//   walking is 1 min per 100 m (lib/trip/transfer.ts).
// - Up to MAX_LEGS buses. A change is the same stop or a walk of up to
//   MAX_WALK_M, plus TRANSFER_BUFFER_MIN, exactly as saved trips count it.
// - Real departures: a round-based search over the timetable (RAPTOR, Delling
//   et al. 2012) from the chosen time, run at a few start times and with the
//   best routes left out in turn, so there's more than one answer.
// - Every direct route (one bus) that works is offered, so overlapping routes
//   ("5 or 15") can be ticked together.

import type { LatLon } from '@/data/placeTypes';
import type { Pattern, StopInfo } from '@/data/types';
import { depOffset, arrOffset, runsOn, tzOf, type ScheduleContext } from '@/lib/schedule/context';
import { addDaysYmd, localParts, serviceDayStartMs } from '@/lib/time';
import { haversineM } from '@/lib/geo/polyline';
import { distanceFrom } from '@/lib/places/nearby';
import { MAX_LEGS, MAX_WALK_M, TRANSFER_BUFFER_MIN, walkMinutes } from '@/lib/trip/transfer';

/** Stops this far (straight line) from the start or end can be used. */
export const ACCESS_RADIUS_M = 2000;
/** Ignore anything arriving later than this after the start time. */
const HORIZON_MS = 4 * 3600_000;
/** Extra start times searched (minutes after the chosen time), for alternatives. */
const OFFSETS_MIN = [0, 15, 30, 45, 60];
/** At most this many suggestions. */
export const MAX_SUGGESTIONS = 6;
/**
 * Ranking cost, in minutes: the trip itself, from setting off to arriving
 * (waiting at home for a later bus is free: it's a trip you'll save and
 * reuse), plus walking counted again (people would rather ride than walk),
 * a penalty per change, and a little for leaving later than the chosen time
 * (so the sooner of two equal trips comes first).
 */
const WALK_EXTRA = 1;
const CHANGE_PENALTY_MIN = 5;
const WAIT_WEIGHT = 0.1;
/** Options costing more than the best by this much aren't shown. */
const COST_SLACK_MIN = 15;

/** The ranking cost of a trip (see WALK_EXTRA). */
function tripCost(leave: number, arrive: number, start: number, walkMin: number, buses: number): number {
  return (arrive - leave) / MIN + WALK_EXTRA * walkMin + CHANGE_PENALTY_MIN * (buses - 1) + (WAIT_WEIGHT * Math.max(0, leave - start)) / MIN;
}

const MIN = 60_000;

// ───────── the network ─────────

type Foot = { to: number; meters: number };
type PatternRef = { routeId: string; p: Pattern; stops: number[] };

/** Stops, walking links between them, and every pattern, indexed for the search. Build once per data set. */
export type Network = {
  stops: readonly StopInfo[];
  index: ReadonlyMap<string, number>;
  foot: readonly Foot[][];
  patterns: readonly PatternRef[];
};

export function buildNetwork(ctx: ScheduleContext, stops: readonly StopInfo[]): Network {
  const served = stops.filter((s) => s.routes.length);
  const index = new Map(served.map((s, i) => [s.id, i]));
  // Walking links within MAX_WALK_M, found through a coarse grid.
  const CELL = 0.01;
  const key = (lat: number, lon: number) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;
  const grid = new Map<string, number[]>();
  served.forEach((s, i) => {
    const k = key(s.lat, s.lon);
    grid.set(k, [...(grid.get(k) ?? []), i]);
  });
  const reach = Math.ceil(MAX_WALK_M / 700); // cells to look across (a cell is ≥ ~700 m wide here)
  const foot = served.map((s, i) => {
    const out: Foot[] = [];
    const gy = Math.floor(s.lat / CELL);
    const gx = Math.floor(s.lon / CELL);
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        for (const j of grid.get(`${gy + dy}:${gx + dx}`) ?? []) {
          if (j === i) continue;
          const t = served[j];
          const meters = Math.round(haversineM([s.lat, s.lon], [t.lat, t.lon]));
          if (meters <= MAX_WALK_M) out.push({ to: j, meters });
        }
      }
    }
    return out;
  });
  const patterns: PatternRef[] = [];
  for (const f of ctx.routes.values()) {
    for (const p of f.patterns) {
      const ids = p.stopIds.map((s) => index.get(s) ?? -1);
      if (ids.every((x) => x >= 0)) patterns.push({ routeId: f.routeId, p, stops: ids });
    }
  }
  return { stops: served, index, foot, patterns };
}

// ───────── trips running in the window ─────────

type Run = { start: number; timing: number };

const runCache = new WeakMap<Pattern, Map<string, Run[]>>();

/** The pattern's trips on these service days, as absolute start times, sorted. */
function runsOf(ctx: ScheduleContext, p: Pattern, ymds: readonly string[]): Run[] {
  const key = ymds.join(',');
  let byKey = runCache.get(p);
  if (!byKey) runCache.set(p, (byKey = new Map()));
  let out = byKey.get(key);
  if (!out) {
    out = [];
    const tz = tzOf(ctx);
    for (const ymd of ymds) {
      const day = serviceDayStartMs(ymd, tz);
      for (const [startSec, timing, serviceId] of p.trips) {
        if (runsOn(ctx, serviceId, ymd)) out.push({ start: day + startSec * 1000, timing });
      }
    }
    out.sort((a, b) => a.start - b.start);
    byKey.set(key, out);
  }
  return out;
}

const depAt = (p: Pattern, r: Run, i: number) => r.start + depOffset(p, r.timing, i) * 1000;
const arrAt = (p: Pattern, r: Run, i: number) => r.start + arrOffset(p, r.timing, i) * 1000;

// ───────── one search ─────────

type RawLeg = { pattern: PatternRef; run: Run; boardI: number; alightI: number; walkBeforeM: number };
type RawJourney = { legs: RawLeg[]; walkAfterM: number; arrive: number };

/** Stops near a set of points: stop index → straight-line metres. */
export function stopsWithin(net: Network, points: readonly LatLon[], maxM = ACCESS_RADIUS_M): Map<number, number> {
  const out = new Map<number, number>();
  net.stops.forEach((s, i) => {
    const m = Math.round(distanceFrom(points, s.lat, s.lon));
    if (m <= maxM) out.set(i, m);
  });
  return out;
}

/**
 * Earliest arrival with 1, 2, … MAX_LEGS buses, leaving at `start`. Returns
 * each round's journey that beats every journey with fewer buses.
 */
function raptor(
  ctx: ScheduleContext,
  net: Network,
  access: ReadonlyMap<number, number>,
  egress: ReadonlyMap<number, number>,
  start: number,
  ymds: readonly string[],
  exclude: ReadonlySet<string>,
): RawJourney[] {
  const n = net.stops.length;
  const rounds = MAX_LEGS;
  // ready[k][s]: earliest time you can board at s after k buses (walks and buffers included).
  const ready: Float64Array[] = [];
  const readyFrom: Int32Array[] = []; // stop you walked from (-1 = start point / same stop)
  const readyWalk: Int32Array[] = [];
  const arr: Float64Array[] = [];
  const arrLeg: (RawLeg | undefined)[][] = [];
  const best = new Float64Array(n).fill(Infinity); // best arrival at s in any round (pruning)

  ready[0] = new Float64Array(n).fill(Infinity);
  readyFrom[0] = new Int32Array(n).fill(-1);
  readyWalk[0] = new Int32Array(n).fill(0);
  for (const [s, m] of access) {
    ready[0][s] = start + walkMinutes(m) * MIN;
    readyWalk[0][s] = m;
  }

  let bestDest = start + HORIZON_MS;
  const found: RawJourney[] = [];

  for (let k = 1; k <= rounds; k++) {
    arr[k] = new Float64Array(n).fill(Infinity);
    arrLeg[k] = new Array(n);
    const prev = ready[k - 1];
    let any = false;
    for (const pr of net.patterns) {
      if (exclude.has(pr.routeId)) continue;
      const p = pr.p;
      const runs = runsOf(ctx, p, ymds);
      if (!runs.length) continue;
      let cur: Run | undefined;
      let boardI = -1;
      for (let i = 0; i < pr.stops.length; i++) {
        const s = pr.stops[i];
        if (cur) {
          const a = arrAt(p, cur, i);
          if (a < arr[k][s] && a < best[s] && a < bestDest) {
            arr[k][s] = a;
            best[s] = a;
            arrLeg[k][s] = { pattern: pr, run: cur, boardI, alightI: i, walkBeforeM: 0 };
            any = true;
          }
        }
        const t = prev[s];
        if (t === Infinity || i === pr.stops.length - 1) continue;
        if (cur && depAt(p, cur, i) <= t) continue; // already on a bus that's here no earlier than we'd be
        // The earliest run leaving stop i at or after t.
        let pick: Run | undefined;
        for (const r of runs) {
          const d = depAt(p, r, i);
          if (d >= t && (!pick || d < depAt(p, pick, i))) {
            pick = r;
            if (r.start > t) break; // runs are sorted by start; later ones leave later
          }
        }
        if (pick && (!cur || depAt(p, pick, i) < depAt(p, cur, i))) {
          cur = pick;
          boardI = i;
        }
      }
    }
    if (!any) break;

    // Reaching B after k buses.
    let bestHere: { s: number; at: number } | undefined;
    for (const [s, m] of egress) {
      const at = arr[k][s] + walkMinutes(m) * MIN;
      if (at < bestDest && (!bestHere || at < bestHere.at)) bestHere = { s, at };
    }
    if (bestHere) {
      bestDest = bestHere.at;
      found.push(reconstruct(k, bestHere.s, egress.get(bestHere.s)!, bestHere.at));
    }
    if (k === rounds) break;

    // Changes: stay (buffer) or walk up to MAX_WALK_M (+ buffer).
    ready[k] = new Float64Array(n).fill(Infinity);
    readyFrom[k] = new Int32Array(n).fill(-1);
    readyWalk[k] = new Int32Array(n).fill(0);
    for (let s = 0; s < n; s++) {
      const a = arr[k][s];
      if (a === Infinity) continue;
      const stay = a + TRANSFER_BUFFER_MIN * MIN;
      if (stay < ready[k][s]) {
        ready[k][s] = stay;
        readyFrom[k][s] = s;
        readyWalk[k][s] = 0;
      }
      for (const f of net.foot[s]) {
        const t = a + (walkMinutes(f.meters) + TRANSFER_BUFFER_MIN) * MIN;
        if (t < ready[k][f.to]) {
          ready[k][f.to] = t;
          readyFrom[k][f.to] = s;
          readyWalk[k][f.to] = f.meters;
        }
      }
    }
  }
  return found;

  function reconstruct(k: number, endStop: number, walkAfterM: number, arrive: number): RawJourney {
    const legs: RawLeg[] = [];
    let s = endStop;
    for (let r = k; r >= 1; r--) {
      const leg = arrLeg[r][s]!;
      const boardStop = leg.pattern.stops[leg.boardI];
      legs.unshift({ ...leg, walkBeforeM: readyWalk[r - 1][boardStop] });
      s = r - 1 > 0 ? readyFrom[r - 1][boardStop] : -1;
    }
    return { legs, walkAfterM, arrive };
  }
}

// ───────── direct routes, exhaustively ─────────

/** For each route + direction, its best single-bus trip from A's stops to B's (if any). */
function directOptions(
  ctx: ScheduleContext,
  net: Network,
  access: ReadonlyMap<number, number>,
  egress: ReadonlyMap<number, number>,
  start: number,
  ymds: readonly string[],
): RawJourney[] {
  const bestBy = new Map<string, { j: RawJourney; cost: number }>();
  for (const pr of net.patterns) {
    const p = pr.p;
    const runs = runsOf(ctx, p, ymds);
    if (!runs.length) continue;
    for (let i = 0; i < pr.stops.length - 1; i++) {
      const aM = access.get(pr.stops[i]);
      if (aM === undefined) continue;
      const t = start + walkMinutes(aM) * MIN;
      let run: Run | undefined;
      for (const r of runs) {
        const d = depAt(p, r, i);
        if (d >= t && (!run || d < depAt(p, run, i))) {
          run = r;
          if (r.start > t) break;
        }
      }
      if (!run) continue;
      for (let j = i + 1; j < pr.stops.length; j++) {
        const eM = egress.get(pr.stops[j]);
        if (eM === undefined) continue;
        const arrive = arrAt(p, run, j) + walkMinutes(eM) * MIN;
        if (arrive > start + HORIZON_MS) continue;
        // Per route + direction, the best stops by cost, not the earliest
        // arrival: the nearest stops win unless another saves real time.
        const leave = depAt(p, run, i) - walkMinutes(aM) * MIN;
        const cost = tripCost(leave, arrive, start, walkMinutes(aM) + walkMinutes(eM), 1);
        const key = `${pr.routeId}:${p.directionId}`;
        const cur = bestBy.get(key);
        if (!cur || cost < cur.cost) {
          bestBy.set(key, { j: { legs: [{ pattern: pr, run, boardI: i, alightI: j, walkBeforeM: aM }], walkAfterM: eM, arrive }, cost });
        }
      }
    }
  }
  return [...bestBy.values()].map((b) => b.j);
}

// ───────── the answer ─────────

export type SuggestLeg = {
  /** Routes that make this ride (more than one = "either"). */
  routeIds: string[];
  directionId: 0 | 1;
  headsign: string;
  board: string;
  alight: string;
  /** The example run: leaves `board`, reaches `alight` (unix ms). */
  depart: number;
  arrive: number;
  /** Walk before getting on: from the start point, or from the previous bus's stop. */
  walkBeforeM: number;
};

export type Suggestion = {
  /** Stable for the same stops: 'board>alight|board>alight'. */
  key: string;
  legs: SuggestLeg[];
  /** Walk from the last stop to B. */
  walkAfterM: number;
  /** When to set off from A, and arrival at B, for the example run. */
  leave: number;
  arrive: number;
  /** Uses the route you came from (route page shortcut). */
  preferred: boolean;
  /** Ranking cost in minutes (lower is better); see WALK_EXTRA. */
  cost: number;
};

export type SuggestInput = {
  ctx: ScheduleContext;
  net: Network;
  from: readonly LatLon[];
  to: readonly LatLon[];
  /** Leave at or after this time (unix ms). */
  start: number;
  /** Put trips using this route first. */
  preferRoute?: string;
};

export type SuggestResult = {
  suggestions: Suggestion[];
  /** No stop within ACCESS_RADIUS_M of the start / end. */
  noStopsNearFrom: boolean;
  noStopsNearTo: boolean;
  /** Straight-line distance from A to B (nearest points), metres. */
  directM: number;
};

/** Bus suggestions from A to B leaving at or after `start`, best first. */
export function suggestTrips({ ctx, net, from, to, start, preferRoute }: SuggestInput): SuggestResult {
  const access = stopsWithin(net, from);
  const egress = stopsWithin(net, to);
  let directM = Infinity;
  for (const [lat, lon] of to) directM = Math.min(directM, distanceFrom(from, lat, lon));
  directM = Math.round(directM);
  if (!access.size || !egress.size) {
    return { suggestions: [], noStopsNearFrom: !access.size, noStopsNearTo: !egress.size, directM };
  }
  const tz = tzOf(ctx);
  const today = localParts(start, tz).ymd;
  // Yesterday's service runs past midnight; tomorrow's starts within the horizon late at night.
  const ymds = [addDaysYmd(today, -1), today, addDaysYmd(today, 1)];

  const raw: RawJourney[] = [...directOptions(ctx, net, access, egress, start, ymds)];
  const none = new Set<string>();
  for (const off of OFFSETS_MIN) raw.push(...raptor(ctx, net, access, egress, start + off * MIN, ymds, none));
  // Alternatives: leave out each route of the best journeys in turn.
  const firsts = raptor(ctx, net, access, egress, start, ymds, none);
  for (const j of firsts) {
    for (const l of j.legs) raw.push(...raptor(ctx, net, access, egress, start, ymds, new Set([l.pattern.routeId])));
  }

  // Group journeys on the same stops (routes merge: "5 or 15"), keeping the earliest arrival.
  const groups = new Map<string, Suggestion>();
  for (const j of raw) {
    const s = toSuggestion(net, j, start, preferRoute);
    const cur = groups.get(s.key);
    if (!cur) {
      groups.set(s.key, s);
      continue;
    }
    cur.legs.forEach((l, i) => {
      for (const r of s.legs[i].routeIds) if (!l.routeIds.includes(r)) l.routeIds.push(r);
    });
    cur.preferred ||= s.preferred;
    if (s.arrive < cur.arrive) {
      const merged = cur.legs.map((l, i) => ({ ...s.legs[i], routeIds: l.routeIds }));
      groups.set(s.key, { ...s, legs: merged, preferred: cur.preferred });
    }
  }

  // A bus is pointless if you'd walk further than walking straight there.
  let list = [...groups.values()].filter((g) => walkOf(g) < directM);
  for (const g of list) g.cost = costOf(g, start);
  // Same routes for every bus (e.g. route 1 from two nearby stops): keep the cheapest.
  const bySig = new Map<string, Suggestion>();
  for (const g of list) {
    const sig = g.legs.map((l) => [...l.routeIds].sort().join('/')).join('>');
    const cur = bySig.get(sig);
    if (!cur || g.cost < cur.cost) bySig.set(sig, g);
  }
  list = [...bySig.values()];
  // A trip with more buses must be cheaper than every trip with fewer.
  // (Trips on the route you came from are always kept.)
  list = list.filter((g) => g.preferred || !list.some((h) => h !== g && h.legs.length < g.legs.length && h.cost <= g.cost));
  const bestCost = Math.min(...list.map((g) => g.cost));
  list = list.filter((g) => g.preferred || g.cost <= bestCost + COST_SLACK_MIN);
  list.sort(
    (a, b) =>
      Number(b.preferred) - Number(a.preferred) ||
      a.cost - b.cost ||
      a.legs.length - b.legs.length ||
      a.arrive - b.arrive ||
      a.key.localeCompare(b.key),
  );
  for (const g of list) for (const l of g.legs) l.routeIds.sort();
  return { suggestions: list.slice(0, MAX_SUGGESTIONS), noStopsNearFrom: false, noStopsNearTo: false, directM };
}

/** Total walking, metres. */
export const walkOf = (s: Pick<Suggestion, 'legs' | 'walkAfterM'>) =>
  s.walkAfterM + s.legs.reduce((t, l) => t + l.walkBeforeM, 0);

function costOf(s: Suggestion, start: number): number {
  const walkMin = walkMinutes(s.walkAfterM) + s.legs.reduce((t, l) => t + walkMinutes(l.walkBeforeM), 0);
  return tripCost(s.leave, s.arrive, start, walkMin, s.legs.length);
}

function toSuggestion(net: Network, j: RawJourney, start: number, preferRoute?: string): Suggestion {
  const legs: SuggestLeg[] = j.legs.map((l) => ({
    routeIds: [l.pattern.routeId],
    directionId: l.pattern.p.directionId,
    headsign: l.pattern.p.headsign,
    board: net.stops[l.pattern.stops[l.boardI]].id,
    alight: net.stops[l.pattern.stops[l.alightI]].id,
    depart: depAt(l.pattern.p, l.run, l.boardI),
    arrive: arrAt(l.pattern.p, l.run, l.alightI),
    walkBeforeM: l.walkBeforeM,
  }));
  const leave = Math.max(start, legs[0].depart - walkMinutes(legs[0].walkBeforeM) * MIN);
  return {
    key: legs.map((l) => `${l.board}>${l.alight}`).join('|'),
    legs,
    walkAfterM: j.walkAfterM,
    leave,
    arrive: j.arrive,
    preferred: !!preferRoute && legs.some((l) => l.routeIds.includes(preferRoute)),
    cost: 0,
  };
}

// ───────── an existing trip, timed like a suggestion ─────────

/**
 * Your trip as it is (its stops and routes), timed like a suggestion: the
 * first run of each bus you can catch from `start`, with the walks from A,
 * between buses and to B. For editing a saved trip in "Trip by location".
 * Null when a bus doesn't run in the next HORIZON_MS.
 */
export function timeLegs({
  ctx,
  net,
  legs,
  from,
  to,
  start,
}: {
  ctx: ScheduleContext;
  net: Network;
  legs: readonly { routeIds: readonly string[]; board: string; alight: string }[];
  from: readonly LatLon[];
  to: readonly LatLon[];
  start: number;
}): Suggestion | null {
  const tz = tzOf(ctx);
  const today = localParts(start, tz).ymd;
  const ymds = [addDaysYmd(today, -1), today, addDaysYmd(today, 1)];
  const stopAt = (id: string) => {
    const i = net.index.get(id);
    return i === undefined ? undefined : net.stops[i];
  };
  const out: SuggestLeg[] = [];
  let ready = start;
  for (let k = 0; k < legs.length; k++) {
    const leg = legs[k];
    const b = stopAt(leg.board);
    const a = stopAt(leg.alight);
    if (!b || !a) return null;
    const walkM =
      k === 0
        ? Math.round(distanceFrom(from, b.lat, b.lon))
        : Math.round(haversineM([stopAt(out[k - 1].alight)!.lat, stopAt(out[k - 1].alight)!.lon], [b.lat, b.lon]));
    const t = ready + (walkMinutes(walkM) + (k > 0 ? TRANSFER_BUFFER_MIN : 0)) * MIN;
    let best: { pr: PatternRef; run: Run; i: number; j: number } | undefined;
    for (const pr of net.patterns) {
      if (!leg.routeIds.includes(pr.routeId)) continue;
      const i = pr.p.stopIds.indexOf(leg.board);
      const j = i < 0 ? -1 : pr.p.stopIds.indexOf(leg.alight, i + 1);
      if (i < 0 || j < 0) continue;
      for (const run of runsOf(ctx, pr.p, ymds)) {
        const d = depAt(pr.p, run, i);
        if (d >= t && d <= start + HORIZON_MS && (!best || d < depAt(best.pr.p, best.run, best.i))) {
          best = { pr, run, i, j };
          break; // runs are sorted: the first that leaves late enough is this pattern's soonest
        }
      }
    }
    if (!best) return null;
    out.push({
      routeIds: [...leg.routeIds],
      directionId: best.pr.p.directionId,
      headsign: best.pr.p.headsign,
      board: leg.board,
      alight: leg.alight,
      depart: depAt(best.pr.p, best.run, best.i),
      arrive: arrAt(best.pr.p, best.run, best.j),
      walkBeforeM: walkM,
    });
    ready = out[k].arrive;
  }
  const last = stopAt(out[out.length - 1].alight)!;
  const walkAfterM = Math.round(distanceFrom(to, last.lat, last.lon));
  return {
    key: out.map((l) => `${l.board}>${l.alight}`).join('|'),
    legs: out,
    walkAfterM,
    leave: out[0].depart - walkMinutes(out[0].walkBeforeM) * MIN,
    arrive: out[out.length - 1].arrive + walkMinutes(walkAfterM) * MIN,
    preferred: false,
    cost: 0,
  };
}
