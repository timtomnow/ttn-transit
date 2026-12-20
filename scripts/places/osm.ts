// OpenStreetMap → raw places and streets (Phase 14). Pure except the fetch in
// `fetchOverpass`. Used only by the owner's `npm run places:import`; the app
// never talks to OpenStreetMap or Overpass.

import type { LatLon, PlaceRow, StreetRow } from '../../src/data/placeTypes';

/** A street as places/osm.json keeps it: like StreetRow, but `p` is plain [lat, lon] pairs. */
export type RawStreet = Omit<StreetRow, 'p'> & { p: LatLon[] };
import { haversineM } from '../../src/lib/geo/polyline';
import { normKey } from '../../src/lib/places/normalize';

export type Bbox = { south: number; west: number; north: number; east: number };

/** Category label for an OSM tag value. Tags not listed here aren't imported. */
export const CATEGORIES: Record<string, Record<string, string>> = {
  amenity: {
    university: 'University',
    college: 'College',
    school: 'School',
    library: 'Library',
    hospital: 'Hospital',
    clinic: 'Clinic',
    doctors: 'Doctor',
    pharmacy: 'Pharmacy',
    townhall: 'City hall',
    courthouse: 'Courthouse',
    police: 'Police',
    fire_station: 'Fire station',
    post_office: 'Post office',
    community_centre: 'Community centre',
    social_facility: 'Social services',
    theatre: 'Theatre',
    cinema: 'Cinema',
    arts_centre: 'Arts centre',
    events_venue: 'Event venue',
    conference_centre: 'Conference centre',
    restaurant: 'Restaurant',
    cafe: 'Café',
    fast_food: 'Fast food',
    pub: 'Pub',
    bar: 'Bar',
    ferry_terminal: 'Ferry terminal',
    bus_station: 'Bus station',
    marketplace: 'Market',
    place_of_worship: 'Place of worship',
    bank: 'Bank',
  },
  shop: {
    supermarket: 'Grocery store',
    mall: 'Shopping centre',
    department_store: 'Department store',
    doityourself: 'Hardware store',
    hardware: 'Hardware store',
    garden_centre: 'Garden centre',
    electronics: 'Electronics store',
    furniture: 'Furniture store',
    sports: 'Sports store',
    books: 'Bookstore',
    variety_store: 'Variety store',
    wholesale: 'Wholesale store',
  },
  tourism: {
    hotel: 'Hotel',
    motel: 'Motel',
    hostel: 'Hostel',
    museum: 'Museum',
    gallery: 'Gallery',
    attraction: 'Attraction',
    camp_site: 'Campground',
    zoo: 'Zoo',
  },
  leisure: {
    park: 'Park',
    sports_centre: 'Sports centre',
    stadium: 'Stadium',
    ice_rink: 'Ice rink',
    golf_course: 'Golf course',
    marina: 'Marina',
    water_park: 'Water park',
    nature_reserve: 'Nature reserve',
  },
  office: { government: 'Government office' },
  aeroway: { aerodrome: 'Airport', terminal: 'Airport terminal' },
  place: {
    city: 'City',
    town: 'Town',
    village: 'Village',
    hamlet: 'Community',
    suburb: 'Neighbourhood',
    neighbourhood: 'Neighbourhood',
    quarter: 'Neighbourhood',
    locality: 'Area',
  },
  landuse: { retail: 'Shopping area' },
};

/** Streets: these highway types, named. */
export const STREET_TYPES = [
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
] as const;

/** Places that can label a street's area when several streets share a name. */
export const AREA_CATEGORIES = new Set(['City', 'Town', 'Village', 'Community', 'Neighbourhood']);

/** Points along a street: one about every STREET_STEP_M. */
export const STREET_STEP_M = 150;
/** Same-named street pieces further apart than this are separate streets. */
const STREET_GAP_M = 600;
/** The same place mapped twice (a node and an area) within this distance is merged. */
const DUPLICATE_M = 250;

/** The two Overpass QL queries: landmarks (centres + tags), then streets (geometry). */
export function overpassQueries(b: Bbox): { places: string; streets: string } {
  const box = `${b.south},${b.west},${b.north},${b.east}`;
  const parts = Object.entries(CATEGORIES).map(
    ([key, values]) => `nwr["${key}"~"^(${Object.keys(values).join('|')})$"]["name"](${box});`,
  );
  return {
    places: `[out:json][timeout:180];(${parts.join('')});out center tags;`,
    streets: `[out:json][timeout:180];way["highway"~"^(${STREET_TYPES.join('|')})$"]["name"](${box});out geom tags;`,
  };
}

export type OsmElement = {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: ({ lat: number; lon: number } | null)[];
  tags?: Record<string, string>;
};

/** Public Overpass servers, tried in turn when one is busy. */
export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

/**
 * POST a query to Overpass, retrying busy servers with backoff (the public
 * servers often answer 429/502/504 at peak times). Owner-only tooling:
 * identifies itself generically.
 */
export async function fetchOverpass(query: string, endpoints: readonly string[] = OVERPASS_ENDPOINTS): Promise<OsmElement[]> {
  let last = '';
  for (let attempt = 0; attempt < endpoints.length * 2; attempt++) {
    const endpoint = endpoints[attempt % endpoints.length];
    if (attempt > 0) {
      const wait = Math.min(60, 10 * 2 ** Math.floor(attempt / endpoints.length));
      console.log(`Overpass: ${last}; trying ${new URL(endpoint).host} in ${wait} s …`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'nansit-places-import' },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!res.ok) {
        last = `HTTP ${res.status} from ${new URL(endpoint).host}`;
        if ([429, 502, 503, 504].includes(res.status)) continue;
        throw new Error(`Overpass: ${last}: ${(await res.text()).slice(0, 200)}`);
      }
      const json = (await res.json()) as { elements?: OsmElement[]; remark?: string };
      if (json.remark && /error|timeout|out of memory/i.test(json.remark)) {
        last = `"${json.remark.slice(0, 120)}" from ${new URL(endpoint).host}`;
        continue;
      }
      return json.elements ?? [];
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Overpass:')) throw err;
      last = `${err instanceof Error ? err.message : String(err)} (${new URL(endpoint).host})`;
    }
  }
  throw new Error(`Overpass: every server was busy or failed (last: ${last}). Try again later.`);
}

export const round5 = (x: number) => Math.round(x * 1e5) / 1e5;
const ll = (lat: number, lon: number): LatLon => [round5(lat), round5(lon)];

function categoryOf(tags: Record<string, string>): string | undefined {
  for (const [key, values] of Object.entries(CATEGORIES)) {
    const label = values[tags[key]];
    if (label) return label;
  }
  return undefined;
}

const ALIAS_TAGS = ['short_name', 'alt_name', 'official_name', 'old_name', 'loc_name', 'name:en'];

function aliasesOf(tags: Record<string, string>, name: string): string[] {
  const seen = new Set([normKey(name)]);
  const out: string[] = [];
  for (const t of ALIAS_TAGS) {
    for (const a of (tags[t] ?? '').split(';').map((s) => s.trim())) {
      const k = normKey(a);
      if (a && !seen.has(k)) {
        seen.add(k);
        out.push(a);
      }
    }
  }
  return out;
}

/** Landmark elements → PlaceRows (no nearest-street yet), duplicates merged. */
export function placesFromOsm(elements: readonly OsmElement[]): PlaceRow[] {
  const rows: (PlaceRow & { rank: number })[] = [];
  for (const e of elements) {
    const tags = e.tags ?? {};
    const name = tags.name?.trim();
    const category = categoryOf(tags);
    const at = e.center ?? (e.lat !== undefined && e.lon !== undefined ? { lat: e.lat, lon: e.lon } : undefined);
    if (!name || !category || !at) continue;
    const row: PlaceRow & { rank: number } = {
      i: `${e.type[0]}${e.id}`,
      n: name,
      c: category,
      p: ll(at.lat, at.lon),
      // An area (way/relation) usually carries more of the tags than a lone node.
      rank: e.type === 'node' ? 0 : 1,
    };
    const aliases = aliasesOf(tags, name);
    if (aliases.length) row.a = aliases;
    if (tags['addr:housenumber'] && tags['addr:street']) row.ad = `${tags['addr:housenumber']} ${tags['addr:street']}`;
    rows.push(row);
  }
  // Same name close together = one place mapped twice (node + area): keep the richer one.
  rows.sort((a, b) => b.rank - a.rank || a.i.localeCompare(b.i));
  const kept: (PlaceRow & { rank: number })[] = [];
  for (const r of rows) {
    const key = normKey(r.n);
    const dup = kept.find((k) => normKey(k.n) === key && haversineM(k.p, r.p) <= DUPLICATE_M);
    if (!dup) {
      kept.push(r);
      continue;
    }
    if (!dup.ad && r.ad) dup.ad = r.ad;
    const aliases = [...(dup.a ?? [])];
    for (const a of r.a ?? []) if (!aliases.some((x) => normKey(x) === normKey(a))) aliases.push(a);
    if (aliases.length) dup.a = aliases;
  }
  return kept
    .map((r): PlaceRow => {
      const out: PlaceRow & { rank?: number } = { ...r };
      delete out.rank;
      return out;
    })
    .sort((a, b) => a.i.localeCompare(b.i, 'en', { numeric: true }));
}

/** Points along a polyline every ~stepM, ends included. */
export function samplePolyline(line: readonly LatLon[], stepM = STREET_STEP_M): LatLon[] {
  if (line.length === 0) return [];
  const out: LatLon[] = [line[0]];
  let carried = 0;
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1];
    const b = line[k];
    const seg = haversineM(a, b);
    let d = stepM - carried;
    while (d < seg) {
      const t = d / seg;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      d += stepM;
    }
    carried = seg - (d - stepM);
  }
  out.push(line[line.length - 1]);
  return out;
}

/** Keep a point only if no kept point is within minM (greedy, in order). */
export function thinPoints(points: readonly LatLon[], minM = STREET_STEP_M * 0.8): LatLon[] {
  const kept: LatLon[] = [];
  for (const p of points) if (!kept.some((k) => haversineM(k, p) < minM)) kept.push(p);
  return kept;
}

const slug = (s: string) => normKey(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Street ways → StreetRows. Same-named ways are joined, then split into
 * separate streets where pieces are more than STREET_GAP_M apart (two
 * "Main Street"s in different towns). Those get `ar` = the nearest town or
 * neighbourhood from `areas`.
 */
export function streetsFromOsm(elements: readonly OsmElement[], areas: readonly PlaceRow[]): RawStreet[] {
  const byName = new Map<string, { name: string; points: LatLon[] }>();
  for (const e of elements) {
    const name = e.tags?.name?.trim();
    const geom = (e.geometry ?? []).filter((g): g is { lat: number; lon: number } => !!g);
    if (!name || geom.length < 1) continue;
    const key = normKey(name);
    const entry = byName.get(key) ?? { name, points: [] };
    entry.points.push(...samplePolyline(geom.map((g) => [g.lat, g.lon] as LatLon)));
    byName.set(key, entry);
  }
  const areaPlaces = areas.filter((a) => AREA_CATEGORIES.has(a.c));
  const out: RawStreet[] = [];
  for (const { name, points } of [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const clusters = cluster(thinPoints(points), STREET_GAP_M);
    clusters.sort((a, b) => a[0][0] - b[0][0] || a[0][1] - b[0][1]);
    clusters.forEach((pts, k) => {
      const row: RawStreet = {
        i: `s:${slug(name)}${k ? `-${k + 1}` : ''}`,
        n: name,
        p: pts.map(([lat, lon]) => ll(lat, lon)),
      };
      if (clusters.length > 1) {
        const mid = pts[Math.floor(pts.length / 2)];
        const near = nearest(areaPlaces, mid);
        if (near) row.ar = near.n;
      }
      out.push(row);
    });
  }
  return out;
}

/** Single-linkage clusters: points within gapM of each other end up together. */
function cluster(points: readonly LatLon[], gapM: number): LatLon[][] {
  const parent = points.map((_, k) => k);
  const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k])));
  for (let a = 0; a < points.length; a++) {
    for (let b = a + 1; b < points.length; b++) {
      if (haversineM(points[a], points[b]) <= gapM) parent[find(a)] = find(b);
    }
  }
  const groups = new Map<number, LatLon[]>();
  points.forEach((p, k) => {
    const g = find(k);
    groups.set(g, [...(groups.get(g) ?? []), p]);
  });
  return [...groups.values()];
}

function nearest<T extends { p: LatLon }>(items: readonly T[], at: LatLon): T | undefined {
  let best: T | undefined;
  let bestM = Infinity;
  for (const it of items) {
    const m = haversineM(it.p, at);
    if (m < bestM) {
      bestM = m;
      best = it;
    }
  }
  return best;
}
