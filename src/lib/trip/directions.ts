// Route directions in the trip wizard. Pure.
//
// A two-way route (the 40: "to Downtown" / "to Woodgrove") can be limited to
// one direction while a bus is being built. The choice lives only in the
// draft's URL (`routes=40-NAN@0`): a saved trip keeps just route ids and stop
// ids, and the get-on → get-off order already fixes the direction.

import type { RouteFile } from '@/data/types';
import type { TripDraft } from './draft';

export type DirectionId = 0 | 1;

export type RouteDirection = {
  routeId: string;
  directionId: DirectionId;
  /** The main pattern's (most trips) headsign, e.g. 'VIU Express - to Downtown'. */
  headsign: string;
};

/** The route's directions in GTFS order, each with its main headsign. */
export function routeDirections(file: RouteFile): RouteDirection[] {
  const out: RouteDirection[] = [];
  for (const dir of [0, 1] as const) {
    const main = file.patterns
      .filter((p) => p.directionId === dir)
      .sort((a, b) => b.trips.length - a.trips.length)[0];
    if (main) out.push({ routeId: file.routeId, directionId: dir, headsign: main.headsign });
  }
  return out;
}

/**
 * Directions you can get on somewhere in `stopIds` (a pattern's last stop
 * doesn't count). Without `stopIds`, every direction with a boardable stop.
 */
export function boardableDirections(file: RouteFile, stopIds?: ReadonlySet<string>): RouteDirection[] {
  return routeDirections(file).filter((d) =>
    file.patterns.some(
      (p) => p.directionId === d.directionId && p.stopIds.slice(0, -1).some((s) => !stopIds || stopIds.has(s)),
    ),
  );
}

/** The route limited to one direction (unchanged if it has no patterns that way). */
export function onlyDirection(file: RouteFile, dir: DirectionId): RouteFile {
  const patterns = file.patterns.filter((p) => p.directionId === dir);
  return patterns.length ? { ...file, patterns } : file;
}

/** Apply the draft's direction limits; files stay in the same order, one per route. */
export function applyDirections(files: readonly RouteFile[], dirs: TripDraft['dirs']): RouteFile[] {
  return files.map((f) => {
    const dir = dirs[f.routeId];
    return dir === undefined ? f : onlyDirection(f, dir);
  });
}

/** Is this route (in this direction, if given) part of the bus being edited? */
export function isDirectionSelected(d: Pick<TripDraft, 'routeIds' | 'dirs'>, routeId: string, dir?: DirectionId): boolean {
  if (!d.routeIds.includes(routeId)) return false;
  const limit = d.dirs[routeId];
  return dir === undefined || limit === undefined || limit === dir;
}

/**
 * Tick or untick a route row. `dir` = the row's direction (undefined for a
 * route shown as one row). `offered` = the directions shown for this route.
 * Both directions ticked = no limit ("either way").
 */
export function toggleDirection(
  d: TripDraft,
  routeId: string,
  dir: DirectionId | undefined,
  offered: readonly DirectionId[] = [],
): TripDraft {
  const dirs = { ...d.dirs };
  const without = () => ({ ...d, routeIds: d.routeIds.filter((r) => r !== routeId), dirs });
  delete dirs[routeId];

  if (dir === undefined) {
    return d.routeIds.includes(routeId) ? without() : { ...d, routeIds: [...d.routeIds, routeId], dirs };
  }
  if (!d.routeIds.includes(routeId)) {
    return { ...d, routeIds: [...d.routeIds, routeId], dirs: { ...dirs, [routeId]: dir } };
  }
  const limit = d.dirs[routeId];
  if (limit === undefined) {
    // Both ticked: keep the other direction if it's on offer, else drop the route.
    const other = (1 - dir) as DirectionId;
    return offered.includes(other) ? { ...d, dirs: { ...dirs, [routeId]: other } } : without();
  }
  if (limit === dir) return without();
  return { ...d, dirs }; // the other direction was ticked: now both
}
