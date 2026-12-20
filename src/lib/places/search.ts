// Place search (Phase 14): runs on the device over the bundled place list.
// Nothing typed is sent anywhere. Pure.

import type { Place } from '@/data/placeTypes';
import { tokens } from './normalize';

export type PlaceHit = {
  place: Place;
  /** The other name that matched ('VIU'), when it wasn't the place's own name. */
  matched?: string;
};

type Entry = { place: Place; names: { text: string; toks: string[]; key: string; alias: boolean }[]; cat: string };

export type PlaceIndex = readonly Entry[];

/** Pre-split every name once; search with searchPlaces. */
export function makePlaceIndex(places: readonly Place[]): PlaceIndex {
  return places.map((place) => {
    const texts: [string, boolean][] = [[place.name, false], ...place.aliases.map((a): [string, boolean] => [a, true])];
    // An address ("900 Fifth Street") or a street's area ("Main Road South Wellington") is searchable too.
    if (place.kind === 'place' && place.detail && /^\d/.test(place.detail)) texts.push([place.detail, false]);
    if (place.kind === 'street' && place.detail) texts.push([`${place.name} ${place.detail}`, false]);
    return {
      place,
      names: texts.map(([text, alias]) => {
        const toks = tokens(text);
        return { text, toks, key: toks.join(' '), alias };
      }),
      cat: tokens(place.category).join(' '),
    };
  });
}

/** 0 = exact, 1 = starts with the query, 2 = every word starts a word, -1 = no match. */
function score(q: string[], qKey: string, toks: string[], key: string): number {
  if (key === qKey) return 0;
  if (key.startsWith(qKey)) return 1;
  return q.every((w) => toks.some((t) => t.startsWith(w))) ? 2 : -1;
}

/**
 * Places matching `query`, best first: exact name or other name ("VIU"),
 * then names starting with it, then names containing every word's start
 * ("island univ"), then the category ("hospital"). "123 Bowen Rd" finds the
 * street when no place has that address. Needs at least 2 characters.
 */
export function searchPlaces(index: PlaceIndex, query: string, limit = 8): PlaceHit[] {
  const q = tokens(query);
  const qKey = q.join(' ');
  if (qKey.replace(/ /g, '').length < 2) return [];
  // A leading house number: also try the rest against street names.
  const qNoNum = /^\d+[a-z]?$/.test(q[0]) && q.length > 1 ? q.slice(1) : null;

  const hits: { hit: PlaceHit; s: number }[] = [];
  for (const e of index) {
    let best = -1;
    let matched: string | undefined;
    for (const n of e.names) {
      let s = score(q, qKey, n.toks, n.key);
      if (s < 0 && qNoNum && e.place.kind === 'street') {
        const sub = score(qNoNum, qNoNum.join(' '), n.toks, n.key);
        if (sub >= 0) s = sub + 0.5;
      }
      if (s >= 0 && (best < 0 || s < best)) {
        best = s;
        matched = n.alias ? n.text : undefined;
      }
    }
    if (best < 0 && e.cat && score(q, qKey, e.cat.split(' '), e.cat) >= 0) best = 3;
    if (best >= 0) hits.push({ hit: matched ? { place: e.place, matched } : { place: e.place }, s: best });
  }
  return hits
    .sort(
      (a, b) =>
        a.s - b.s ||
        a.hit.place.name.length - b.hit.place.name.length ||
        a.hit.place.name.localeCompare(b.hit.place.name) ||
        a.hit.place.id.localeCompare(b.hit.place.id),
    )
    .slice(0, limit)
    .map((h) => h.hit);
}
