// "Trip by location" (Phase 15): changing a suggestion's first or last stop
// along the same route(s) and direction, and several picked suggestions kept
// in the URL (each becomes its own trip). Pure.

import type { LatLon } from '@/data/placeTypes';
import type { RouteFile, StopInfo } from '@/data/types';
import { distanceFrom } from '@/lib/places/nearby';
import { connectingRoutes, type DraftLeg } from '@/lib/trip/draft';
import { onlyDirection } from '@/lib/trip/directions';
import type { DirectionId } from '@/lib/trip/directions';

/** The leg's routes, limited to the direction it rides. */
export function legFiles(files: readonly RouteFile[], routeIds: readonly string[], dir: DirectionId): RouteFile[] {
  return files.filter((f) => routeIds.includes(f.routeId)).map((f) => onlyDirection(f, dir));
}

export type StopChoice = { stopId: string; meters: number };

/** Stops where you could get on instead, so these routes still reach `alight`: nearest to `near` first. */
export function boardChoices(
  files: readonly RouteFile[],
  alight: string,
  stopById: ReadonlyMap<string, Pick<StopInfo, 'lat' | 'lon'>>,
  near: readonly LatLon[],
  limit = 40,
): StopChoice[] {
  const ids = new Set<string>();
  for (const f of files) for (const p of f.patterns) for (const s of p.stopIds) ids.add(s);
  return rank([...ids].filter((s) => s !== alight && connectingRoutes(files, s, alight).length > 0), stopById, near, limit);
}

/** Stops where you could get off instead, reachable from `board`: nearest to `near` first. */
export function alightChoices(
  files: readonly RouteFile[],
  board: string,
  stopById: ReadonlyMap<string, Pick<StopInfo, 'lat' | 'lon'>>,
  near: readonly LatLon[],
  limit = 40,
): StopChoice[] {
  const ids = new Set<string>();
  for (const f of files) for (const p of f.patterns) for (const s of p.stopIds) ids.add(s);
  return rank([...ids].filter((s) => s !== board && connectingRoutes(files, board, s).length > 0), stopById, near, limit);
}

function rank(
  ids: readonly string[],
  stopById: ReadonlyMap<string, Pick<StopInfo, 'lat' | 'lon'>>,
  near: readonly LatLon[],
  limit: number,
): StopChoice[] {
  return ids
    .flatMap((stopId) => {
      const s = stopById.get(stopId);
      return s ? [{ stopId, meters: Math.round(distanceFrom(near, s.lat, s.lon)) }] : [];
    })
    .sort((a, b) => a.meters - b.meters || a.stopId.localeCompare(b.stopId))
    .slice(0, limit);
}

/**
 * A leg after its stops change: only the routes that still connect them stay
 * ticked (if none of the ticked ones do, every route that does).
 */
export function refitLeg(files: readonly RouteFile[], leg: DraftLeg): DraftLeg {
  const all = connectingRoutes(files, leg.board, leg.alight);
  const kept = leg.routeIds.filter((r) => all.includes(r));
  return { ...leg, routeIds: kept.length ? kept : all };
}

// ───────── several picked suggestions in the URL ─────────

/** A suggestion you picked (key = the suggestion it came from), maybe with changed stops/routes and a name. */
export type Picked = { key: string; legs: DraftLeg[]; name?: string };

const legsText = (legs: readonly DraftLeg[]) => legs.map((l) => `${l.routeIds.join(',')}:${l.board}:${l.alight}`).join('|');

/** 'key~legs~name;key~legs~name' (the name is URI-encoded, '~' too; '' = automatic). */
export function pickedToParam(list: readonly Picked[]): string {
  return list.map((p) => `${p.key}~${legsText(p.legs)}~${p.name === undefined ? '' : encodeURIComponent(p.name).replace(/~/g, '%7E')}`).join(';');
}

export function pickedFromParam(v: string | null | undefined): Picked[] {
  const out: Picked[] = [];
  for (const part of (v ?? '').split(';')) {
    const [key, legsPart, name] = part.split('~');
    if (!key || !legsPart) continue;
    const legs: DraftLeg[] = [];
    for (const l of legsPart.split('|')) {
      const [routes, board, alight] = l.split(':');
      const routeIds = [...new Set((routes ?? '').split(',').filter(Boolean))];
      if (routeIds.length && board && alight) legs.push({ routeIds, board, alight });
    }
    if (!legs.length) continue;
    let decoded: string | undefined;
    try {
      decoded = name ? decodeURIComponent(name) : undefined;
    } catch {
      decoded = undefined;
    }
    out.push({ key, legs, ...(decoded !== undefined && { name: decoded }) });
  }
  return out;
}

/** The key a Suggestion on these stops has ('board>alight|…'). */
export const keyOfLegs = (legs: readonly Pick<DraftLeg, 'board' | 'alight'>[]) =>
  legs.map((l) => `${l.board}>${l.alight}`).join('|');
