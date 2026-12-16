// GTFS feed files → the compact JSON dataset described in plan.md §5.1.
// Pure apart from hashing: no file or network I/O, so it's unit-testable.

import { createHash } from 'node:crypto';
import { parseCsv, parseGtfsTime, type Row } from './csv';
import type { FeedFiles } from './readFeed';
import {
  DATA_SCHEMA_VERSION,
  type DataMeta,
  type Pattern,
  type RouteFile,
  type RouteInfo,
  type ServiceDates,
  type ShapeData,
  type StopInfo,
  type TripRow,
} from '../../src/data/types';
import { encodePolyline, haversineM, lengthM, simplify, type LatLon } from '../../src/lib/geo/polyline';

export type Dataset = {
  meta: DataMeta;
  routes: RouteInfo[];
  stops: StopInfo[];
  services: ServiceDates;
  routeFiles: Map<string, RouteFile>;
};

export type BuildOptions = {
  source: string;
  builtAt?: number;
  /** Douglas–Peucker tolerance for route shapes, metres. */
  shapeToleranceM?: number;
};

const REQUIRED = ['agency.txt', 'routes.txt', 'stops.txt', 'trips.txt', 'stop_times.txt'];

export const hashOf = (json: string) => createHash('sha1').update(json).digest('hex').slice(0, 10);

function table(files: FeedFiles, name: string): Row[] {
  const text = files.get(name);
  return text === undefined ? [] : parseCsv(text);
}

/** Natural route order: 1, 5, 6, …, 9, 15, 15A, 20, 20A, 25, … */
export function compareRouteShortNames(a: string, b: string): number {
  const pa = /^(\d+)(.*)$/.exec(a);
  const pb = /^(\d+)(.*)$/.exec(b);
  if (pa && pb) {
    const d = Number(pa[1]) - Number(pb[1]);
    return d !== 0 ? d : pa[2].localeCompare(pb[2]);
  }
  if (pa) return -1;
  if (pb) return 1;
  return a.localeCompare(b);
}

// ───────── services (calendar.txt + calendar_dates.txt) ─────────

function ymdToDate(ymd: string): Date {
  return new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
}
function dateToYmd(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function buildServices(files: FeedFiles): ServiceDates {
  const sets = new Map<string, Set<string>>();
  const get = (id: string) => {
    let s = sets.get(id);
    if (!s) sets.set(id, (s = new Set()));
    return s;
  };
  // BC Transit's feed has no calendar.txt, but support it in case that changes.
  for (const r of table(files, 'calendar.txt')) {
    const s = get(r.service_id);
    for (let d = ymdToDate(r.start_date); dateToYmd(d) <= r.end_date; d.setUTCDate(d.getUTCDate() + 1)) {
      if (r[WEEKDAYS[d.getUTCDay()]] === '1') s.add(dateToYmd(d));
    }
  }
  for (const r of table(files, 'calendar_dates.txt')) {
    if (r.exception_type === '1') get(r.service_id).add(r.date);
    else if (r.exception_type === '2') get(r.service_id).delete(r.date);
  }
  const out: ServiceDates = {};
  for (const id of [...sets.keys()].sort()) out[id] = [...sets.get(id)!].sort();
  return out;
}

// ───────── main build ─────────

type StopTime = {
  seq: number;
  stopId: string;
  arr: number | null;
  dep: number | null;
  dist: number | null;
  timepoint: 0 | 1;
};

/** Fill missing (non-timepoint) times by linear interpolation along distance, else index. */
function interpolate(sts: StopTime[]): void {
  let lastKnown = -1;
  for (let i = 0; i < sts.length; i++) {
    if (sts[i].arr === null) continue;
    if (lastKnown >= 0 && i - lastKnown > 1) {
      const a = sts[lastKnown];
      const b = sts[i];
      for (let k = lastKnown + 1; k < i; k++) {
        const useDist = a.dist !== null && b.dist !== null && sts[k].dist !== null && b.dist > a.dist;
        const f = useDist
          ? (sts[k].dist! - a.dist!) / (b.dist! - a.dist!)
          : (k - lastKnown) / (i - lastKnown);
        const t = Math.round(a.dep! + f * (b.arr! - a.dep!));
        sts[k].arr = t;
        sts[k].dep = t;
      }
    }
    lastKnown = i;
  }
  if (sts[0].arr === null || sts[sts.length - 1].arr === null) {
    throw new Error('Trip has no time at its first or last stop');
  }
}

export function buildDataset(files: FeedFiles, opts: BuildOptions): Dataset {
  for (const f of REQUIRED) {
    if (!files.has(f)) throw new Error(`GTFS feed is missing ${f}`);
  }
  const tolerance = opts.shapeToleranceM ?? 5;

  const agency = table(files, 'agency.txt')[0];
  const feedInfo = table(files, 'feed_info.txt')[0];
  const services = buildServices(files);

  // Routes
  const routeRows = table(files, 'routes.txt');
  const routeIds = new Set(routeRows.map((r) => r.route_id));
  const sortedRoutes = [...routeRows].sort((a, b) =>
    compareRouteShortNames(a.route_short_name || a.route_id, b.route_short_name || b.route_id),
  );
  const routes: RouteInfo[] = sortedRoutes.map((r, i) => ({
    id: r.route_id,
    short: r.route_short_name || r.route_id,
    long: r.route_long_name ?? '',
    color: (r.route_color || '6B7280').toUpperCase(),
    textColor: (r.route_text_color || 'FFFFFF').toUpperCase(),
    sort: i,
  }));

  // Stops
  const stopRows = table(files, 'stops.txt');
  const stopById = new Map(stopRows.map((s) => [s.stop_id, s]));

  // Trips
  const tripRows = table(files, 'trips.txt');
  const tripById = new Map<string, Row>();
  for (const t of tripRows) {
    if (!routeIds.has(t.route_id)) throw new Error(`Trip ${t.trip_id} references unknown route ${t.route_id}`);
    if (!services[t.service_id]) services[t.service_id] = []; // service with no dates: keep, harmless
    tripById.set(t.trip_id, t);
  }

  // Stop times grouped by trip
  const byTrip = new Map<string, StopTime[]>();
  for (const r of table(files, 'stop_times.txt')) {
    if (!tripById.has(r.trip_id)) throw new Error(`stop_times references unknown trip ${r.trip_id}`);
    if (!stopById.has(r.stop_id)) throw new Error(`stop_times references unknown stop ${r.stop_id}`);
    const hasTime = !!r.arrival_time?.trim();
    const arr = hasTime ? parseGtfsTime(r.arrival_time) : null;
    const dep = r.departure_time?.trim() ? parseGtfsTime(r.departure_time) : arr;
    const st: StopTime = {
      seq: Number(r.stop_sequence),
      stopId: r.stop_id,
      arr,
      dep,
      dist: r.shape_dist_traveled?.trim() ? Number(r.shape_dist_traveled) : null,
      // GTFS: timepoint defaults to exact (1) when times are present.
      timepoint: r.timepoint === '0' ? 0 : r.timepoint === '1' ? 1 : hasTime ? 1 : 0,
    };
    let list = byTrip.get(r.trip_id);
    if (!list) byTrip.set(r.trip_id, (list = []));
    list.push(st);
  }

  // Shapes
  const shapePts = new Map<string, { seq: number; pt: LatLon; dist: number | null }[]>();
  for (const r of table(files, 'shapes.txt')) {
    let list = shapePts.get(r.shape_id);
    if (!list) shapePts.set(r.shape_id, (list = []));
    list.push({
      seq: Number(r.shape_pt_sequence),
      pt: [Number(r.shape_pt_lat), Number(r.shape_pt_lon)],
      dist: r.shape_dist_traveled?.trim() ? Number(r.shape_dist_traveled) : null,
    });
  }
  const shapeCache = new Map<string, ShapeData>();
  const shapeData = (shapeId: string): ShapeData | null => {
    if (shapeCache.has(shapeId)) return shapeCache.get(shapeId)!;
    const pts = shapePts.get(shapeId);
    if (!pts || pts.length < 2) return null;
    pts.sort((a, b) => a.seq - b.seq);
    const line = pts.map((p) => p.pt);
    const last = pts[pts.length - 1].dist;
    const data: ShapeData = {
      poly: encodePolyline(simplify(line, tolerance)),
      lenM: Math.round(last ?? lengthM(line)),
    };
    shapeCache.set(shapeId, data);
    return data;
  };

  // Patterns, built per route
  type PatternBuild = Pattern & { timingIndex: Map<string, number> };
  const patternsByRoute = new Map<string, Map<string, PatternBuild>>();
  const stopRoutes = new Map<string, Set<string>>();
  let tripCount = 0;

  for (const [tripId, sts] of byTrip) {
    const trip = tripById.get(tripId)!;
    sts.sort((a, b) => a.seq - b.seq);
    interpolate(sts);
    tripCount++;

    const start = sts[0].arr!;
    const arr = sts.map((s) => s.arr! - start);
    const dep = sts.map((s) => s.dep! - start);
    const hasDwell = dep.some((d, i) => d !== arr[i]);
    const stopIds = sts.map((s) => s.stopId);
    const timepoint = sts.map((s) => s.timepoint);
    const seqs = sts.map((s) => s.seq);
    const trivialSeq = seqs.every((q, i) => q === i + 1);
    const directionId = (trip.direction_id === '1' ? 1 : 0) as 0 | 1;
    const headsign = trip.trip_headsign ?? '';
    const shapeId = trip.shape_id ?? '';

    const key = [
      directionId,
      headsign,
      shapeId,
      stopIds.join(','),
      timepoint.join(''),
      trivialSeq ? '' : seqs.join(','),
    ].join('|');
    let routePatterns = patternsByRoute.get(trip.route_id);
    if (!routePatterns) patternsByRoute.set(trip.route_id, (routePatterns = new Map()));
    let p = routePatterns.get(key);
    if (!p) {
      // Distance along shape: from shape_dist_traveled, else cumulative straight-line.
      let cum = 0;
      const distM = sts.map((s, i) => {
        if (s.dist !== null) return Math.round(s.dist);
        if (i > 0) {
          const a = stopById.get(sts[i - 1].stopId)!;
          const b = stopById.get(s.stopId)!;
          cum += haversineM([+a.stop_lat, +a.stop_lon], [+b.stop_lat, +b.stop_lon]);
        }
        return Math.round(cum);
      });
      p = {
        id: '',
        directionId,
        headsign,
        shapeId,
        stopIds,
        distM,
        timepoint,
        timings: [],
        trips: [],
        timingIndex: new Map(),
        ...(trivialSeq ? {} : { stopSeq: seqs }),
      };
      routePatterns.set(key, p);
      for (const sid of stopIds) {
        let set = stopRoutes.get(sid);
        if (!set) stopRoutes.set(sid, (set = new Set()));
        set.add(trip.route_id);
      }
    }
    const tKey = arr.join(',') + (hasDwell ? '|' + dep.join(',') : '');
    let ti = p.timingIndex.get(tKey);
    if (ti === undefined) {
      ti = p.timings.length;
      p.timings.push(hasDwell ? { arr, dep } : { arr });
      p.timingIndex.set(tKey, ti);
    }
    const row: TripRow = [start, ti, trip.service_id, tripId, trip.block_id ?? ''];
    p.trips.push(row);
  }

  // Finalise route files
  const routeFiles = new Map<string, RouteFile>();
  const routeHashes: Record<string, string> = {};
  let patternCount = 0;
  let timingCount = 0;
  const usedShapes = new Set<string>();
  for (const route of routes) {
    const built = [...(patternsByRoute.get(route.id)?.values() ?? [])];
    // Main pattern first in each direction (most trips), then by headsign.
    built.sort(
      (a, b) =>
        a.directionId - b.directionId ||
        b.trips.length - a.trips.length ||
        a.headsign.localeCompare(b.headsign),
    );
    const patterns: Pattern[] = built.map((p, i) => ({
      id: `${route.id}:${p.directionId}:${i}`,
      directionId: p.directionId,
      headsign: p.headsign,
      shapeId: p.shapeId,
      stopIds: p.stopIds,
      distM: p.distM,
      timepoint: p.timepoint,
      ...(p.stopSeq ? { stopSeq: p.stopSeq } : {}),
      timings: p.timings,
      trips: p.trips.sort((a, b) => a[0] - b[0] || a[3].localeCompare(b[3])),
    }));
    const shapes: Record<string, ShapeData> = {};
    for (const p of patterns) {
      if (!p.shapeId || shapes[p.shapeId]) continue;
      const s = shapeData(p.shapeId);
      if (s) {
        shapes[p.shapeId] = s;
        usedShapes.add(p.shapeId);
      }
    }
    patternCount += patterns.length;
    timingCount += patterns.reduce((n, p) => n + p.timings.length, 0);
    const file: RouteFile = { routeId: route.id, patterns, shapes };
    routeFiles.set(route.id, file);
    routeHashes[route.id] = hashOf(JSON.stringify(file));
  }

  const routeOrder = new Map(routes.map((r) => [r.id, r.sort]));
  const stops: StopInfo[] = stopRows
    .map((s) => ({
      id: s.stop_id,
      code: s.stop_code || s.stop_id,
      name: s.stop_name,
      lat: Number(s.stop_lat),
      lon: Number(s.stop_lon),
      wheelchair: (Number(s.wheelchair_boarding) || 0) as 0 | 1 | 2,
      routes: [...(stopRoutes.get(s.stop_id) ?? [])].sort(
        (a, b) => routeOrder.get(a)! - routeOrder.get(b)!,
      ),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const allDates = Object.values(services).flat().sort();
  const meta: DataMeta = {
    schemaVersion: DATA_SCHEMA_VERSION,
    feedVersion: feedInfo?.feed_version ?? '',
    feedStart: feedInfo?.feed_start_date || allDates[0] || '',
    feedEnd: feedInfo?.feed_end_date || allDates[allDates.length - 1] || '',
    builtAt: opts.builtAt ?? Date.now(),
    timezone: agency?.agency_timezone || 'America/Vancouver',
    agencyName: agency?.agency_name ?? '',
    source: opts.source,
    counts: {
      routes: routes.length,
      stops: stops.length,
      trips: tripCount,
      patterns: patternCount,
      timings: timingCount,
      shapes: usedShapes.size,
    },
    files: {
      routes: hashOf(JSON.stringify(routes)),
      stops: hashOf(JSON.stringify(stops)),
      services: hashOf(JSON.stringify(services)),
    },
    routeFiles: routeHashes,
  };

  return { meta, routes, stops, services, routeFiles };
}
