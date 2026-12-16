// "When do buses leave this stop?" Scheduled times only. Realtime is merged on
// top in Phase 4.

import { depOffset, indexesOf, runsOn, scanDays, selectRoutes, type ScheduleContext } from './context';

export type ScheduledStopEvent = {
  routeId: string;
  patternId: string;
  directionId: 0 | 1;
  headsign: string;
  /** Not stable across feeds: use for realtime matching only, never persist. */
  tripId: string;
  blockId: string;
  /** GTFS service day 'YYYYMMDD' the trip belongs to (realtime start_date). */
  serviceDay: string;
  /** Trip start, seconds since service-day start (realtime start_time). */
  startSec: number;
  /** Index into the pattern's timings (internal; for realtime merging). */
  timing: number;
  /** Position of the stop in the pattern. */
  stopIndex: number;
  /** Departure at this stop: seconds since service-day start (may exceed 24 h). */
  sec: number;
  /** Departure at this stop: unix ms. */
  at: number;
  /** Timed stop (exact) vs estimated. */
  timepoint: boolean;
  /** This is the trip's first stop. */
  isOrigin: boolean;
  /** This is the trip's last stop: the bus arrives here and ends (no boarding). */
  isTerminus: boolean;
};

export type DeparturesOptions = {
  /** Only these routes (must be loaded in the context). Default: all loaded routes. */
  routeIds?: readonly string[];
  directionId?: 0 | 1;
  /** Unix ms; events at or after this time. */
  from: number;
  limit?: number;
  /** Include buses that end at this stop (default false: you can't board them). */
  includeTerminating?: boolean;
  maxDays?: number;
};

export function departuresAt(
  ctx: ScheduleContext,
  stopId: string,
  opts: DeparturesOptions,
): ScheduledStopEvent[] {
  const routes = selectRoutes(ctx, opts.routeIds);
  const limit = opts.limit ?? 10;

  return scanDays(
    ctx,
    opts.from,
    limit,
    (ymd, dayStart) => {
      const events: ScheduledStopEvent[] = [];
      for (const route of routes) {
        for (const p of route.patterns) {
          if (opts.directionId !== undefined && p.directionId !== opts.directionId) continue;
          const last = p.stopIds.length - 1;
          for (const i of indexesOf(p, stopId)) {
            if (i === last && !opts.includeTerminating) continue;
            for (const [startSec, timing, serviceId, tripId, blockId] of p.trips) {
              if (!runsOn(ctx, serviceId, ymd)) continue;
              const sec = startSec + depOffset(p, timing, i);
              events.push({
                routeId: route.routeId,
                patternId: p.id,
                directionId: p.directionId,
                headsign: p.headsign,
                tripId,
                blockId,
                serviceDay: ymd,
                startSec,
                timing,
                stopIndex: i,
                sec,
                at: dayStart + sec * 1000,
                timepoint: p.timepoint[i] === 1,
                isOrigin: i === 0,
                isTerminus: i === last,
              });
            }
          }
        }
      }
      return events;
    },
    opts.maxDays,
  );
}
