// The linear trip view (plan.md Phase 9): a straight line of stops from a few
// before my stop to where I get off, with the approaching buses placed on it.
// Pure.
//
// Either/or trips ("5 or 15") can approach my stop along different streets.
// The line is drawn from one reference pattern, and every bus is placed by how
// far it is from my stop along ITS OWN route, so equal distance = equal height.

import type { Pattern } from '@/data/types';
import type { TripLeg } from '@/types';
import { legSpanOnPattern } from '@/lib/schedule';
import { selectRoutes, type ScheduleContext } from '@/lib/schedule/context';
import { findPattern, type LiveTripOption } from './merge';
import { approachingVehicles, type TripBoard } from './trip';

export type LinearRole = 'before' | 'board' | 'ride' | 'alight';

export type LinearStop = {
  stopId: string;
  /** Metres along the line from my stop (negative before it). */
  x: number;
  timepoint: boolean;
  role: LinearRole;
};

export type LinearLine = {
  routeId: string;
  patternId: string;
  stops: LinearStop[];
  /** Index of my (get-on) stop in `stops`. */
  boardSlot: number;
};

/** How many stops before mine the line shows. */
export const LINEAR_BEFORE = 8;

/**
 * The line for a trip leg, from the most frequent pattern that makes the trip
 * (stable while you look at it, unlike "the next bus's pattern").
 */
export function linearLine(ctx: ScheduleContext, leg: TripLeg, before = LINEAR_BEFORE): LinearLine | null {
  let best: { routeId: string; p: Pattern; span: NonNullable<ReturnType<typeof legSpanOnPattern>> } | null = null;
  for (const file of selectRoutes(ctx, leg.routeIds)) {
    for (const p of file.patterns) {
      const span = legSpanOnPattern(p, leg);
      if (span && (!best || p.trips.length > best.p.trips.length)) best = { routeId: file.routeId, p, span };
    }
  }
  if (!best) return null;
  const { p, span } = best;
  const b = span.board.last;
  const a = span.alight.first;
  const from = Math.max(0, b - before);
  const stops: LinearStop[] = [];
  for (let i = from; i <= a; i++) {
    stops.push({
      stopId: p.stopIds[i],
      x: p.distM[i] - p.distM[b],
      timepoint: p.timepoint[i] === 1,
      role: i < b ? 'before' : i === b ? 'board' : i === a ? 'alight' : 'ride',
    });
  }
  return { routeId: best.routeId, patternId: p.id, stops, boardSlot: b - from };
}

/**
 * Fractional position on the line for a point `x` metres from my stop:
 * 0 = first stop shown, 1 = second, … Linear between stops (stops are evenly
 * spaced on screen, not by distance). Below 0 = further back than the line shows.
 */
export function slotOf(line: LinearLine, x: number): number {
  const s = line.stops;
  if (!s.length) return 0;
  if (x <= s[0].x) return s.length > 1 && x < s[0].x ? -1 : 0;
  for (let i = 1; i < s.length; i++) {
    if (x <= s[i].x) {
      const span = s[i].x - s[i - 1].x;
      return i - 1 + (span > 0 ? (x - s[i - 1].x) / span : 0);
    }
  }
  return s.length - 1;
}

export type LinearBus = {
  vehicleId: string;
  routeId: string;
  /** Fractional slot on the line; -1 = further back than the line shows. */
  slot: number;
  /** Metres still to go to my stop (≥ 0). */
  toGoM: number;
  /** The trip it's running (for its ETA to my stop). */
  option: LiveTripOption;
};

/**
 * The approaching buses on the line: the same set the map shows
 * (`approachingVehicles`), placed by their distance to my stop along their
 * own pattern.
 */
export function linearBuses(ctx: ScheduleContext, line: LinearLine, board: TripBoard): LinearBus[] {
  const wanted = new Set(approachingVehicles(board).map((v) => v.id));
  const out: LinearBus[] = [];
  for (const o of board.upcoming) {
    if (!o.vehicle || !wanted.has(o.vehicle.id) || !o.progress) continue;
    if (out.some((b) => b.vehicleId === o.vehicle!.id)) continue;
    const p = findPattern(ctx, o.routeId, o.patternId);
    if (!p) continue;
    const x = o.progress.distM - p.distM[o.board.index]; // negative = still coming
    const bus: LinearBus = {
      vehicleId: o.vehicle.id,
      routeId: o.routeId,
      slot: Math.min(slotOf(line, x), line.boardSlot), // never drawn past my stop while it's still due
      toGoM: Math.max(0, -x),
      option: o,
    };
    out.push(bus);
  }
  return out.sort((a, b) => a.toGoM - b.toGoM);
}

/** The most stops before mine the line will stretch to, to reach the nearest bus. */
export const LINEAR_MAX_BEFORE = 30;

/**
 * How many stops before mine to show so the nearest approaching bus is on the
 * line (at least LINEAR_BEFORE, at most LINEAR_MAX_BEFORE). Pick it once per
 * visit and keep it: the bus then moves down a steady line.
 */
export function linearBeforeFor(ctx: ScheduleContext, leg: TripLeg, board: TripBoard): number {
  const wide = linearLine(ctx, leg, LINEAR_MAX_BEFORE);
  if (!wide) return LINEAR_BEFORE;
  const nearest = linearBuses(ctx, wide, board)[0];
  if (!nearest || nearest.slot < 0) return LINEAR_BEFORE;
  // One stop of margin behind the bus.
  const needed = wide.boardSlot - Math.floor(nearest.slot) + 1;
  return Math.min(LINEAR_MAX_BEFORE, Math.max(LINEAR_BEFORE, needed));
}
