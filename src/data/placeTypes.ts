// The place list (Phase 14): landmarks and streets people can search to find
// the bus stops near them. Built by scripts/places/ from places/osm.json
// (OpenStreetMap) + places/curated.csv (the owner's aliases and additions)
// into places/places.json, which the app downloads and searches on the
// device. Nothing typed ever leaves the phone.

export const PLACES_SCHEMA_VERSION = 1;

/** [lat, lon], rounded to 5 decimals (~1 m). */
export type LatLon = [number, number];

/** A landmark: one point (an area's centre). */
export type PlaceRow = {
  /** OSM id ('n123' node, 'w123' way, 'r123' relation) or 'c:<slug>' for a curated addition. */
  i: string;
  /** Name. */
  n: string;
  /** Category label, e.g. 'University', 'Hotel', 'Neighbourhood'. */
  c: string;
  /** Other names: short names, old names, acronyms ('VIU'). */
  a?: string[];
  /** Street address, e.g. '900 Fifth Street'. */
  ad?: string;
  /** No address: the nearest street, e.g. 'Bowen Road'. */
  nr?: string;
  p: LatLon;
};

/** A street: points every ~150 m along it, so "stops along Bowen Road" works. */
export type StreetRow = {
  /** 's:<slug>' (+ '-2', '-3' … when several streets share a name). */
  i: string;
  n: string;
  a?: string[];
  /** Town or neighbourhood, set when several separate streets share the name. */
  ar?: string;
  /**
   * Points as whole 1e-5 degrees, delta-coded (it compresses far better):
   * [lat0, lon0, lat1 − lat0, lon1 − lon0, …]. unpackPlaces decodes it.
   */
  p: number[];
};

/** Encode [lat, lon] points for StreetRow.p. */
export function encodePoints(points: readonly LatLon[]): number[] {
  const out: number[] = [];
  let lat = 0;
  let lon = 0;
  for (const [a, b] of points) {
    const ia = Math.round(a * 1e5);
    const ib = Math.round(b * 1e5);
    out.push(ia - lat, ib - lon);
    lat = ia;
    lon = ib;
  }
  return out;
}

/** Decode StreetRow.p. */
export function decodePoints(p: readonly number[]): LatLon[] {
  const out: LatLon[] = [];
  let lat = 0;
  let lon = 0;
  for (let k = 0; k + 1 < p.length; k += 2) {
    lat += p[k];
    lon += p[k + 1];
    out.push([lat / 1e5, lon / 1e5]);
  }
  return out;
}

/** places/places.json */
export type PlacesFile = {
  v: number;
  note: string;
  /** When the OpenStreetMap data was downloaded, 'YYYY-MM-DD'. */
  osmDate: string;
  attribution: string;
  places: PlaceRow[];
  streets: StreetRow[];
};

/** What the app works with: a landmark or a street, ready to search. */
export type Place = {
  id: string;
  kind: 'place' | 'street';
  name: string;
  /** 'Street' for streets. */
  category: string;
  aliases: string[];
  /** Address, "Near <street>", or a street's area: the line under the name. */
  detail?: string;
  points: LatLon[];
};

/** Unpack places.json into Place objects. */
export function unpackPlaces(file: PlacesFile): Place[] {
  if (file.v !== PLACES_SCHEMA_VERSION) {
    throw new Error(`Place list format v${file.v} doesn't match this app (v${PLACES_SCHEMA_VERSION}). Refresh to update.`);
  }
  const out: Place[] = [];
  for (const r of file.places) {
    out.push({
      id: r.i,
      kind: 'place',
      name: r.n,
      category: r.c,
      aliases: r.a ?? [],
      detail: r.ad ?? (r.nr ? `Near ${r.nr}` : undefined),
      points: [r.p],
    });
  }
  for (const r of file.streets) {
    out.push({ id: r.i, kind: 'street', name: r.n, category: 'Street', aliases: r.a ?? [], detail: r.ar, points: decodePoints(r.p) });
  }
  return out;
}
