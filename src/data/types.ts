// Shape of the generated static data in public/data/ (plan.md §5.1).
// Written by scripts/gtfs/ at build time and read by src/data/loader.ts at
// runtime. Bump DATA_SCHEMA_VERSION on any breaking change to these types.
//
// NOTE: everything here (tripId, patternId, shapeId, serviceId) is regenerated
// with each feed and is NOT stable. Never persist these ids in user data; only
// routeId and stopId are stable (see CLAUDE.md).

export const DATA_SCHEMA_VERSION = 1;

/** data/meta.json: small, fetched network-first so new data is noticed. */
export type DataMeta = {
  schemaVersion: number;
  /** feed_info.feed_version from BC Transit. */
  feedVersion: string;
  /** First / last service date the feed covers, 'YYYYMMDD'. */
  feedStart: string;
  feedEnd: string;
  /** Unix ms when the data was built. */
  builtAt: number;
  /** IANA timezone of the agency (America/Vancouver). */
  timezone: string;
  agencyName: string;
  /** Where the feed came from: 'live' | 'sample' | a file path. */
  source: string;
  counts: {
    routes: number;
    stops: number;
    trips: number;
    patterns: number;
    timings: number;
    shapes: number;
  };
  /** Content hashes, used as ?v= cache-busters for the other files. */
  files: { routes: string; stops: string; services: string };
  routeFiles: Record<string, string>;
};

/** data/routes.json entries. */
export type RouteInfo = {
  /** GTFS route_id, e.g. '5-NAN'. Stable: safe to persist. */
  id: string;
  /** route_short_name, e.g. '5', '15A'. */
  short: string;
  /** route_long_name, e.g. 'Fairview'. */
  long: string;
  /** Hex without '#', e.g. '8CC63F'. */
  color: string;
  textColor: string;
  /** Natural sort position (1, 5, …, 15, 15A, 20, 20A, …). */
  sort: number;
};

/** data/stops.json entries. */
export type StopInfo = {
  /** GTFS stop_id. Stable: safe to persist. */
  id: string;
  /** stop_code: the number on the bus-stop sign (same as id in this feed). */
  code: string;
  name: string;
  lat: number;
  lon: number;
  /** wheelchair_boarding: 0 unknown, 1 accessible, 2 not accessible. */
  wheelchair: 0 | 1 | 2;
  /** Route ids that serve this stop, in route sort order. */
  routes: string[];
};

/** data/services.json: service_id → active service dates ('YYYYMMDD'), sorted. */
export type ServiceDates = Record<string, string[]>;

/**
 * One timing variant for a pattern: offsets in seconds from the trip's first
 * arrival, one per stop. `dep` is present only when some stop has dwell time
 * (departure ≠ arrival).
 */
export type PatternTiming = {
  arr: number[];
  dep?: number[];
};

/** [startSec, timingIndex, serviceId, tripId, blockId] */
export type TripRow = [number, number, string, string, string];

/**
 * A unique ordered stop list for one route + direction + headsign. Every trip
 * belongs to exactly one pattern and uses one of its timing variants.
 */
export type Pattern = {
  /** Build-local id, e.g. '5-NAN:1:0'. Not stable across builds. */
  id: string;
  directionId: 0 | 1;
  headsign: string;
  shapeId: string;
  /** Ordered stop ids. */
  stopIds: string[];
  /** Distance along the shape in metres, per stop (from shape_dist_traveled). */
  distM: number[];
  /** 1 = timepoint (timed stop printed on schedules), 0 = estimated, per stop. */
  timepoint: (0 | 1)[];
  /**
   * GTFS stop_sequence per stop, ONLY when it isn't simply 1..n (it is 1..n for
   * every trip in BC Transit's feed today). Realtime updates reference stops by
   * stop_sequence: use seqToIndex() in src/lib/realtime, never assume.
   */
  stopSeq?: number[];
  timings: PatternTiming[];
  /** Sorted by startSec. startSec is seconds since service-day midnight and may exceed 86 400. */
  trips: TripRow[];
};

export type ShapeData = {
  /** Google encoded polyline (precision 5), simplified to ~5 m. */
  poly: string;
  /** Full (unsimplified) length in metres. */
  lenM: number;
};

/** data/route/<routeId>.json */
export type RouteFile = {
  routeId: string;
  patterns: Pattern[];
  shapes: Record<string, ShapeData>;
};
