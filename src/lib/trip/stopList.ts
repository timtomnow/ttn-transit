// Stop lists for the wizard's Stops step. Pure.
//
// Timed stops (timepoints) are always shown; the stops between two timed
// stops fold into one "N more stops" row that expands (plan.md §8 #1).

import type { RouteFile } from '@/data/types';
import { alightOptions, routeStopLists, stopsServedBy } from '@/lib/schedule';
import { boardableStops } from './draft';
import { onlyDirection, routeDirections } from './directions';
import type { Walk } from './transfer';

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

/** A heading (route chip + direction headsign) over a list of stops. */
export type BoardSection = {
  key: string;
  routeId: string;
  directionId: 0 | 1;
  /** The direction's main headsign. */
  headsign: string;
  /**
   * The route runs both ways, so the headsign tells the sections apart. False
   * for one-way and loop routes (a loop's headsign changes along the way):
   * show the route name instead.
   */
  twoWay: boolean;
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
  return files.flatMap((f) => {
    const lists = routeStopLists(f);
    return lists.map((l) => ({
      key: `${f.routeId}:${l.directionId}`,
      routeId: f.routeId,
      directionId: l.directionId,
      headsign: l.headsigns[0],
      twoWay: lists.length > 1,
      items: l.stops
        .filter((s, i, all) => boardable.has(s.stopId) && all.findIndex((x) => x.stopId === s.stopId) === i)
        .map((s) => ({ stopId: s.stopId, timepoint: s.timepoint, routeIds: served.get(s.stopId) ?? [] })),
    }));
  });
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

/**
 * A later bus's "Where do you get on?": the stops within walking distance
 * (`nearby`, nearest first), under one heading per selected route and
 * direction you can board there. A stop both directions use (an exchange
 * bay) appears under each. The nearest direction comes first.
 */
export function nearSections(
  files: readonly RouteFile[],
  nearby: readonly Pick<Walk, 'toStopId' | 'meters'>[],
): BoardSection[] {
  const distance = new Map(nearby.map((w) => [w.toStopId, w.meters]));
  const sections: BoardSection[] = [];
  const boardableBy = new Map<string, string[]>(); // stop → routes you can board there
  for (const f of files) {
    const all = routeDirections(f);
    for (const d of all) {
      const timepoint = new Map<string, boolean>();
      for (const p of f.patterns) {
        if (p.directionId !== d.directionId) continue;
        p.stopIds.slice(0, -1).forEach((s, i) => {
          if (!distance.has(s)) return;
          timepoint.set(s, timepoint.get(s) || p.timepoint[i] === 1);
          const by = boardableBy.get(s) ?? [];
          if (!by.includes(f.routeId)) boardableBy.set(s, [...by, f.routeId]);
        });
      }
      const items = nearby
        .filter((w) => timepoint.has(w.toStopId))
        .map((w) => ({ stopId: w.toStopId, timepoint: timepoint.get(w.toStopId)!, routeIds: [] as string[] }));
      if (items.length) {
        sections.push({ key: `${f.routeId}:${d.directionId}`, routeId: f.routeId, directionId: d.directionId, headsign: d.headsign, twoWay: all.length > 1, items });
      }
    }
  }
  for (const s of sections) for (const it of s.items) it.routeIds = boardableBy.get(it.stopId) ?? [];
  const first = (s: BoardSection) => distance.get(s.items[0].stopId) ?? Infinity;
  return sections.sort((a, b) => first(a) - first(b));
}

/**
 * "Where do you get off?" split by direction, for a get-on stop that some
 * selected route serves both ways (an exchange bay): one heading per route
 * and direction, nearest first within each. Null when every route goes only
 * one way from here: then the single `alightItems` list is clear as it is.
 */
export function alightSections(files: readonly RouteFile[], boardStopId: string): BoardSection[] | null {
  const merged = new Map(alightItems(files, boardStopId).map((i) => [i.stopId, i]));
  const sections: BoardSection[] = [];
  let split = false;
  for (const f of files) {
    const all = routeDirections(f);
    const dirs = all
      .map((d) => ({ d, opts: alightOptions([onlyDirection(f, d.directionId)], boardStopId) }))
      .filter((x) => x.opts.length);
    if (dirs.length > 1) split = true;
    for (const { d, opts } of dirs) {
      sections.push({
        key: `${f.routeId}:${d.directionId}`,
        routeId: f.routeId,
        directionId: d.directionId,
        headsign: d.headsign,
        twoWay: all.length > 1,
        items: opts.map((o) => ({
          stopId: o.stopId,
          timepoint: o.timepoint,
          routeIds: merged.get(o.stopId)?.routeIds ?? [f.routeId],
          rideSec: o.minRideSec,
        })),
      });
    }
  }
  return split ? sections : null;
}
