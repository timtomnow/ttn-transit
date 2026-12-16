// Stop lists for the wizard's Stops step. Pure.
//
// Timed stops (timepoints) are always shown; the stops between two timed
// stops fold into one "N more stops" row that expands (plan.md §8 #1).

import type { RouteFile } from '@/data/types';
import { alightOptions, routeStopLists, stopsServedBy } from '@/lib/schedule';
import { boardableStops } from './draft';

export type StopItem = {
  stopId: string;
  timepoint: boolean;
  /** Selected routes serving it (for badges). */
  routeIds: string[];
  /** Get-off list only: shortest scheduled ride from the get-on stop, seconds. */
  rideSec?: number;
};

export type StopRow = { kind: 'stop'; item: StopItem } | { kind: 'more'; key: string; items: StopItem[] };

/** Timed stops stay; runs of untimed stops between them fold into one row. */
export function foldBetweenTimepoints(items: readonly StopItem[]): StopRow[] {
  const rows: StopRow[] = [];
  let run: StopItem[] = [];
  const flush = () => {
    if (run.length === 1) rows.push({ kind: 'stop', item: run[0] });
    else if (run.length > 1) rows.push({ kind: 'more', key: `${run[0].stopId}…${run[run.length - 1].stopId}`, items: run });
    run = [];
  };
  for (const it of items) {
    if (it.timepoint) {
      flush();
      rows.push({ kind: 'stop', item: it });
    } else run.push(it);
  }
  flush();
  return rows;
}

export type BoardSection = {
  key: string;
  routeId: string;
  directionId: 0 | 1;
  headsign: string;
  items: StopItem[];
};

/**
 * "Where do you get on?": one section per selected route and direction, in
 * travel order, badged with every selected route serving each stop (the
 * either/or union, plan.md §8 #2). Stops you can't board at (a route's last
 * stop) are left out.
 */
export function boardSections(files: readonly RouteFile[]): BoardSection[] {
  const served = stopsServedBy(files);
  const boardable = boardableStops(files);
  return files.flatMap((f) =>
    routeStopLists(f).map((l) => ({
      key: `${f.routeId}:${l.directionId}`,
      routeId: f.routeId,
      directionId: l.directionId,
      headsign: l.headsigns[0],
      items: l.stops
        .filter((s, i, all) => boardable.has(s.stopId) && all.findIndex((x) => x.stopId === s.stopId) === i)
        .map((s) => ({ stopId: s.stopId, timepoint: s.timepoint, routeIds: served.get(s.stopId) ?? [] })),
    })),
  );
}

/**
 * "Where do you get off?": every stop reachable from `boardStopId` on the
 * selected routes, nearest first (so only the right direction appears), with
 * the routes that actually make that ride.
 */
export function alightItems(files: readonly RouteFile[], boardStopId: string): StopItem[] {
  return alightOptions(files, boardStopId).map((o) => ({
    stopId: o.stopId,
    timepoint: o.timepoint,
    routeIds: o.routeIds,
    rideSec: o.minRideSec,
  }));
}
