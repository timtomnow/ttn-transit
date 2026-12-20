// Turn route files into GeoJSON the map can draw. Pure: no MapLibre, no DOM.
// GeoJSON coordinates are [lon, lat] (the reverse of our LatLon).

import type { Pattern, RouteFile, RouteInfo, StopInfo } from '@/data/types';
import type { TripLeg } from '@/types';
import { legSpanOnPattern } from '@/lib/schedule/tripOptions';
import { readableTextColor } from '@/lib/color';
import { shapeGeom, sliceShape } from '@/lib/geo/project';

export type LngLat = [number, number];
export type PointGeometry = { type: 'Point'; coordinates: LngLat };
export type LineGeometry = { type: 'LineString'; coordinates: LngLat[] };
export type Feature<G, P> = { type: 'Feature'; geometry: G; properties: P };
export type FeatureCollection<G, P> = { type: 'FeatureCollection'; features: Feature<G, P>[] };
/** [[west, south], [east, north]] */
export type Bounds = [LngLat, LngLat];

export const EMPTY_COLLECTION: FeatureCollection<never, never> = { type: 'FeatureCollection', features: [] };

/** Roughly downtown Nanaimo, for a map with nothing to fit yet. */
export const NANAIMO_CENTER: LngLat = [-123.94, 49.17];

const FALLBACK_COLOR = '71717A'; // ink-500, for a route with no colour in the feed
const HEX = /^[0-9a-f]{6}$/i;

/** '#RRGGBB' for a GTFS colour, with a neutral fallback. */
export function cssColor(hex: string | undefined): string {
  return `#${hex && HEX.test(hex) ? hex : FALLBACK_COLOR}`;
}

/** Route colour and a readable text colour on it, both as '#RRGGBB'. */
export function routeColors(route: Pick<RouteInfo, 'color' | 'textColor'> | undefined): {
  color: string;
  textColor: string;
} {
  const bg = route?.color && HEX.test(route.color) ? route.color : FALLBACK_COLOR;
  return { color: `#${bg}`, textColor: `#${readableTextColor(bg, route?.textColor ?? 'FFFFFF')}` };
}

export type LineProps = {
  routeId: string;
  shapeId: string;
  color: string;
  /** Drawn thin and faded (context), under the normal lines. */
  muted?: boolean;
};

export type PatternFilter = (p: Pattern, file: RouteFile) => boolean;

/**
 * One line per distinct shape on these routes, in the route's colour. Several
 * patterns often share a shape, so each is drawn once. `filter` limits it to
 * some patterns (e.g. one direction).
 */
export function routeLines(
  files: Iterable<RouteFile>,
  routes: ReadonlyMap<string, RouteInfo>,
  filter?: PatternFilter,
): FeatureCollection<LineGeometry, LineProps> {
  const features: Feature<LineGeometry, LineProps>[] = [];
  for (const file of files) {
    const seen = new Set<string>();
    const { color } = routeColors(routes.get(file.routeId));
    for (const p of file.patterns) {
      if (seen.has(p.shapeId) || (filter && !filter(p, file))) continue;
      const shape = file.shapes[p.shapeId];
      if (!shape) continue;
      seen.add(p.shapeId);
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: shapeGeom(shape).pts.map(([lat, lon]) => [lon, lat]) },
        properties: { routeId: file.routeId, shapeId: p.shapeId, color },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

/**
 * The part of each route you actually ride on a trip leg: from the get-on
 * stop to the get-off stop, one line per distinct shape segment.
 */
export function legSegments(
  files: Iterable<RouteFile>,
  leg: Pick<TripLeg, 'routeIds' | 'board' | 'alight'>,
  routes: ReadonlyMap<string, RouteInfo>,
): FeatureCollection<LineGeometry, LineProps> {
  const features: Feature<LineGeometry, LineProps>[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    if (!leg.routeIds.includes(file.routeId)) continue;
    const { color } = routeColors(routes.get(file.routeId));
    for (const p of file.patterns) {
      const span = legSpanOnPattern(p, leg);
      const shape = file.shapes[p.shapeId];
      if (!span || !shape) continue;
      const from = p.distM[span.board.last];
      const to = p.distM[span.alight.first];
      const key = `${file.routeId}|${p.shapeId}|${Math.round(from)}|${Math.round(to)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: sliceShape(shapeGeom(shape), from, to).map(([lat, lon]) => [lon, lat]) },
        properties: { routeId: file.routeId, shapeId: p.shapeId, color },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

/** The same collection with every line marked muted (faded context). */
export function muted<P extends LineProps>(fc: FeatureCollection<LineGeometry, P>): FeatureCollection<LineGeometry, P> {
  return { ...fc, features: fc.features.map((f) => ({ ...f, properties: { ...f.properties, muted: true } })) };
}

export type StopProps = {
  stopId: string;
  name: string;
  /** A timed stop (printed on schedules) on at least one of the patterns. */
  timepoint: boolean;
  /** Colour of the first route (in the given file order) that serves it. */
  color: string;
};

/** The stops on these routes, each once. Timepoints are flagged so the map can draw them larger. */
export function routeStops(
  files: Iterable<RouteFile>,
  stops: ReadonlyMap<string, StopInfo>,
  routes: ReadonlyMap<string, RouteInfo>,
  filter?: PatternFilter,
): FeatureCollection<PointGeometry, StopProps> {
  const byId = new Map<string, Feature<PointGeometry, StopProps>>();
  for (const file of files) {
    const { color } = routeColors(routes.get(file.routeId));
    for (const p of file.patterns) {
      if (filter && !filter(p, file)) continue;
      p.stopIds.forEach((id, i) => {
        const existing = byId.get(id);
        if (existing) {
          if (p.timepoint[i]) existing.properties.timepoint = true;
          return;
        }
        const s = stops.get(id);
        if (!s) return;
        byId.set(id, {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
          properties: { stopId: id, name: s.name, timepoint: p.timepoint[i] === 1, color },
        });
      });
    }
  }
  return { type: 'FeatureCollection', features: [...byId.values()] };
}

/**
 * board: get on (green). alight: get off (red). stop: a change at one stop,
 * or "this stop" on a stop page (accent colour).
 */
export type PinKind = 'board' | 'alight' | 'stop';
/**
 * label: the letter drawn beside the pin. 'A' gets on the first bus and 'B'
 * gets off it; the second bus is C/D and the third E/F. '' = no label.
 */
export type PinProps = { kind: PinKind; stopId: string; name: string; label: string };

/** Map letter for a trip's stops: leg 0 → A (on) / B (off), leg 1 → C / D, … */
export const pinLetter = (leg: number, end: 'board' | 'alight') =>
  String.fromCharCode(65 + leg * 2 + (end === 'alight' ? 1 : 0));

function pinFeature(s: StopInfo, kind: PinKind, label: string): Feature<PointGeometry, PinProps> {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
    properties: { kind, stopId: s.id, name: s.name, label },
  };
}

/**
 * Pins for the chosen stops (any may be missing). `leg` picks the letters:
 * 0 = A/B (the default), 1 = C/D, 2 = E/F (the wizard's later buses).
 */
export function stopPins(
  pins: Partial<Record<PinKind, string>>,
  stops: ReadonlyMap<string, StopInfo>,
  leg = 0,
): FeatureCollection<PointGeometry, PinProps> {
  const features: Feature<PointGeometry, PinProps>[] = [];
  for (const kind of ['stop', 'board', 'alight'] as const) {
    const s = pins[kind] ? stops.get(pins[kind]!) : undefined;
    if (s) features.push(pinFeature(s, kind, kind === 'stop' ? '' : pinLetter(leg, kind)));
  }
  return { type: 'FeatureCollection', features };
}

const firstStop = (c: TripLeg['board']) => (c.kind === 'stop' ? c.stopId : c.fromStopId);

/**
 * Lettered pins for every bus of a trip: A/B, then C/D, then E/F. Getting off
 * one bus and on the next at the same stop is one pin labelled "B·C".
 */
export function tripPins(
  legs: readonly Pick<TripLeg, 'board' | 'alight'>[],
  stops: ReadonlyMap<string, StopInfo>,
): FeatureCollection<PointGeometry, PinProps> {
  const features: Feature<PointGeometry, PinProps>[] = [];
  legs.forEach((leg, i) => {
    const board = stops.get(firstStop(leg.board));
    const prevOff = i > 0 ? firstStop(legs[i - 1].alight) : undefined;
    if (board) {
      if (prevOff === board.id) {
        features.pop(); // the previous bus's "off" pin, now merged
        features.push(pinFeature(board, 'stop', `${pinLetter(i - 1, 'alight')}·${pinLetter(i, 'board')}`));
      } else {
        features.push(pinFeature(board, 'board', pinLetter(i, 'board')));
      }
    }
    const alight = stops.get(firstStop(leg.alight));
    if (alight) features.push(pinFeature(alight, 'alight', pinLetter(i, 'alight')));
  });
  return { type: 'FeatureCollection', features };
}

/** Bounding box of all points and lines in these collections, or null if empty. */
export function boundsOf(
  ...collections: FeatureCollection<PointGeometry | LineGeometry, unknown>[]
): Bounds | null {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  const add = ([lon, lat]: LngLat) => {
    if (lon < w) w = lon;
    if (lon > e) e = lon;
    if (lat < s) s = lat;
    if (lat > n) n = lat;
  };
  for (const fc of collections) {
    for (const f of fc.features) {
      if (f.geometry.type === 'Point') add(f.geometry.coordinates);
      else f.geometry.coordinates.forEach(add);
    }
  }
  return w === Infinity ? null : [
    [w, s],
    [e, n],
  ];
}

/** A box about `radiusM` metres around a point (for "show this stop and its streets"). */
export function boundsAround([lon, lat]: LngLat, radiusM: number): Bounds {
  const dLat = radiusM / 111_320;
  const dLon = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
  return [
    [lon - dLon, lat - dLat],
    [lon + dLon, lat + dLat],
  ];
}

/** `b` grown to also cover these points ([lon, lat]). Null only if both are empty. */
export function extendBounds(b: Bounds | null, points: readonly LngLat[]): Bounds | null {
  if (!b && !points.length) return null;
  let [[w, s], [e, n]] = b ?? [points[0], points[0]];
  for (const [lon, lat] of points) {
    w = Math.min(w, lon);
    e = Math.max(e, lon);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  return [
    [w, s],
    [e, n],
  ];
}

/** A short stable string for a bounds value, so "fit to this" only fires when it really changes. */
export function boundsKey(b: Bounds | null | undefined): string {
  return b ? b.flat().map((v) => v.toFixed(4)).join(',') : '';
}

/**
 * Just these stops (e.g. the stops near a place), each drawn large in the
 * colour of its first route.
 */
export function stopPoints(
  stopIds: readonly string[],
  stops: ReadonlyMap<string, StopInfo>,
  routes: ReadonlyMap<string, RouteInfo>,
): FeatureCollection<PointGeometry, StopProps> {
  const features: Feature<PointGeometry, StopProps>[] = [];
  for (const id of new Set(stopIds)) {
    const s = stops.get(id);
    if (!s) continue;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      properties: { stopId: id, name: s.name, timepoint: true, color: routeColors(routes.get(s.routes[0])).color },
    });
  }
  return { type: 'FeatureCollection', features };
}

/**
 * A plain pin where a searched place is (a street: its middle point). Its
 * stopId is '' (not a stop): tap handlers ignore it.
 */
export function placePin(name: string, points: readonly [number, number][]): FeatureCollection<PointGeometry, PinProps> {
  const p = points[Math.floor(points.length / 2)];
  return {
    type: 'FeatureCollection',
    features: p
      ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [p[1], p[0]] }, properties: { kind: 'stop', stopId: '', name, label: '' } }]
      : [],
  };
}

/** A FeatureCollection of bare points ([lat, lon]), e.g. for boundsOf. */
export function latLonPoints(points: readonly [number, number][]): FeatureCollection<PointGeometry, Record<string, never>> {
  return {
    type: 'FeatureCollection',
    features: points.map(([lat, lon]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: {} })),
  };
}

/**
 * Pins for the two ends of a "Trip by location": A (start, drawn like a
 * get-on pin) and B (end, like a get-off pin) at each end's middle point
 * (a street: its middle). Not stops (stopId ''), so taps ignore them.
 */
export function endPins(
  from?: { name: string; points: readonly [number, number][] },
  to?: { name: string; points: readonly [number, number][] },
): FeatureCollection<PointGeometry, PinProps> {
  const features: Feature<PointGeometry, PinProps>[] = [];
  const add = (end: typeof from, kind: 'board' | 'alight', label: string) => {
    const p = end?.points[Math.floor(end.points.length / 2)];
    if (end && p) {
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [p[1], p[0]] }, properties: { kind, stopId: '', name: end.name, label } });
    }
  };
  add(from, 'board', 'A');
  add(to, 'alight', 'B');
  return { type: 'FeatureCollection', features };
}
