// "Trip by location" (Phase 15): the From / To ends and the chosen buses,
// as they're kept in the URL. Pure.
//
// An end is 'me' (your location: the URL never holds coordinates, it's asked
// for again), 'stop:<stop_id>' or 'place:<place id>'.

import type { DraftLeg } from '@/lib/trip/draft';
import { MAX_LEGS } from '@/lib/trip/transfer';

export type LocSpec = { kind: 'me' } | { kind: 'stop'; id: string } | { kind: 'place'; id: string };

export function parseLoc(v: string | null | undefined): LocSpec | undefined {
  if (!v) return undefined;
  if (v === 'me') return { kind: 'me' };
  const at = v.indexOf(':');
  const kind = v.slice(0, at);
  const id = v.slice(at + 1);
  if (at > 0 && id && (kind === 'stop' || kind === 'place')) return { kind, id };
  return undefined;
}

export const locToParam = (l: LocSpec): string => (l.kind === 'me' ? 'me' : `${l.kind}:${l.id}`);

export const sameLoc = (a?: LocSpec, b?: LocSpec) => !!a && !!b && locToParam(a) === locToParam(b);

/** The chosen buses, URL form: 'r1,r2:board:alight|r3:board:alight'. Bad parts are dropped. */
export function legsToParam(legs: readonly DraftLeg[]): string {
  return legs.map((l) => `${l.routeIds.join(',')}:${l.board}:${l.alight}`).join('|');
}

export function legsFromParam(v: string | null | undefined): DraftLeg[] {
  const out: DraftLeg[] = [];
  for (const part of (v ?? '').split('|')) {
    const [routes, board, alight] = part.split(':');
    const routeIds = [...new Set((routes ?? '').split(',').filter(Boolean))];
    if (routeIds.length && board && alight) out.push({ routeIds, board, alight });
  }
  return out.slice(0, MAX_LEGS);
}

/** The key a Suggestion has for these legs ('board>alight|…'). */
export const legsKey = (legs: readonly Pick<DraftLeg, 'board' | 'alight'>[]) =>
  legs.map((l) => `${l.board}>${l.alight}`).join('|');
