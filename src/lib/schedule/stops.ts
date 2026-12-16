// Stop lists for the trip wizard and route views.

import type { Pattern, RouteFile } from '@/data/types';
import { depOffset, arrOffset } from './context';

export type RouteStopEntry = {
  stopId: string;
  /** Timed stop on at least one pattern. */
  timepoint: boolean;
  /** Not every trip stops here (short-turn or branch only). */
  partial: boolean;
};

export type RouteStopList = {
  routeId: string;
  directionId: 0 | 1;
  /** Headsigns in this direction, main pattern first. */
  headsigns: string[];
  stops: RouteStopEntry[];
};

/**
 * Merge a route's patterns into one ordered stop list per direction. The main
 * pattern (most trips) is the backbone. Stops that only appear on other
 * patterns (short-turns, branches) are inserted after the nearest preceding
 * stop they share with the list. Repeated stops on loop routes are kept.
 */
export function routeStopLists(file: RouteFile): RouteStopList[] {
  const out: RouteStopList[] = [];
  for (const dir of [0, 1] as const) {
    const patterns = file.patterns
      .filter((p) => p.directionId === dir)
      .sort((a, b) => b.trips.length - a.trips.length);
    if (!patterns.length) continue;

    const main = patterns[0];
    const stops: RouteStopEntry[] = main.stopIds.map((stopId, i) => ({
      stopId,
      timepoint: main.timepoint[i] === 1,
      partial: false,
    }));
    const mainSet = new Set(main.stopIds);

    for (const p of patterns.slice(1)) {
      let insertAt = 0; // position after the last shared stop seen
      p.stopIds.forEach((stopId, i) => {
        const found = stops.findIndex((s, k) => k >= insertAt && s.stopId === stopId);
        if (found >= 0) {
          if (p.timepoint[i] === 1) stops[found].timepoint = true;
          insertAt = found + 1;
        } else {
          stops.splice(insertAt, 0, { stopId, timepoint: p.timepoint[i] === 1, partial: true });
          insertAt++;
        }
      });
    }
    // Stops on the main pattern but skipped by a pattern are still "full".
    // Only inserted stops are partial.
    for (const s of stops) if (!mainSet.has(s.stopId)) s.partial = true;

    out.push({
      routeId: file.routeId,
      directionId: dir,
      headsigns: [...new Set(patterns.map((p) => p.headsign))],
      stops,
    });
  }
  return out;
}

/** stopId → route ids (among `files`) that serve it. Order follows `files`. */
export function stopsServedBy(files: readonly RouteFile[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const f of files) {
    for (const p of f.patterns) {
      for (const s of p.stopIds) {
        const list = map.get(s);
        if (!list) map.set(s, [f.routeId]);
        else if (!list.includes(f.routeId)) list.push(f.routeId);
      }
    }
  }
  return map;
}

export type AlightOption = {
  stopId: string;
  /** Routes (among the given files) that go from the board stop to here. */
  routeIds: string[];
  /** Shortest scheduled ride from the board stop, in seconds. */
  minRideSec: number;
  timepoint: boolean;
};

/** Fastest scheduled ride from index i to j on a pattern, over its timing variants. */
function minRide(p: Pattern, i: number, j: number): number {
  let best = Infinity;
  for (let t = 0; t < p.timings.length; t++) {
    best = Math.min(best, arrOffset(p, t, j) - depOffset(p, t, i));
  }
  return best;
}

/**
 * Stops reachable after boarding at `boardStopId` on any of `files` (the
 * wizard's "where are you getting off?" list), nearest first.
 */
export function alightOptions(files: readonly RouteFile[], boardStopId: string): AlightOption[] {
  const byStop = new Map<string, AlightOption>();
  for (const f of files) {
    for (const p of f.patterns) {
      p.stopIds.forEach((s, i) => {
        if (s !== boardStopId || i === p.stopIds.length - 1) return;
        for (let j = i + 1; j < p.stopIds.length; j++) {
          const stopId = p.stopIds[j];
          if (stopId === boardStopId) break; // looped back around
          const ride = minRide(p, i, j);
          const cur = byStop.get(stopId);
          if (!cur) {
            byStop.set(stopId, {
              stopId,
              routeIds: [f.routeId],
              minRideSec: ride,
              timepoint: p.timepoint[j] === 1,
            });
          } else {
            if (!cur.routeIds.includes(f.routeId)) cur.routeIds.push(f.routeId);
            cur.minRideSec = Math.min(cur.minRideSec, ride);
            cur.timepoint ||= p.timepoint[j] === 1;
          }
        }
      });
    }
  }
  return [...byStop.values()].sort((a, b) => a.minRideSec - b.minRideSec || a.stopId.localeCompare(b.stopId));
}
