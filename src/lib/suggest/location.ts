// "Trip by location" (Phase 15): the From / To ends as they're kept in the
// URL. Pure. (The ticked suggestions' URL form is in edit.ts.)
//
// An end is 'me' (your location: the URL never holds coordinates, it's asked
// for again), 'stop:<stop_id>' or 'place:<place id>'.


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
