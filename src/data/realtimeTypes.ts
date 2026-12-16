// JSON served by the realtime Worker (worker/, plan.md §5.2). Shared by the
// Worker (which writes it) and the app (which reads it). Plain types only:
// this file must stay runtime-agnostic.
//
// All instants are unix ms. `startSec` is seconds since service-day start (GTFS
// start_time, may exceed 24 h). `startDate` is the service day 'YYYYMMDD'.
// tripId values are NOT stable across feed regenerations: never persist them.

export const RT_SCHEMA_VERSION = 1;

export type RtFeedName = 'vehicles' | 'tripUpdates' | 'alerts';

export type RtVehicle = {
  /** Vehicle id from the feed (bus number). */
  id: string;
  label?: string;
  tripId?: string;
  routeId?: string;
  directionId?: 0 | 1;
  startDate?: string;
  startSec?: number;
  lat: number;
  lon: number;
  /** Degrees clockwise from north, when the feed provides it. */
  bearing?: number;
  /** Metres per second. */
  speed?: number;
  /** Current or next stop (see `status`). */
  stopId?: string;
  stopSeq?: number;
  status?: 'INCOMING_AT' | 'STOPPED_AT' | 'IN_TRANSIT_TO';
  occupancy?: string;
  /** When the position was recorded. */
  ts?: number;
};

export type RtStopTimeUpdate = {
  stopId?: string;
  seq?: number;
  /** Predicted arrival / departure (unix ms). `dep` is omitted when equal to `arr`. */
  arr?: number;
  dep?: number;
  /** Seconds late (+) or early (−) vs schedule, as reported by the feed. */
  delay?: number;
  /** The bus will not stop here. */
  skipped?: boolean;
  /** The feed has no prediction for this stop. */
  noData?: boolean;
};

export type RtTripUpdate = {
  tripId?: string;
  routeId?: string;
  directionId?: 0 | 1;
  startDate?: string;
  startSec?: number;
  canceled: boolean;
  /** Trip-level delay in seconds, when given. */
  delay?: number;
  vehicleId?: string;
  ts?: number;
  stops: RtStopTimeUpdate[];
};

export type RtAlertEntity = {
  routeId?: string;
  stopId?: string;
  tripId?: string;
  directionId?: 0 | 1;
};

export type RtAlert = {
  id: string;
  header: string;
  description: string;
  url?: string;
  cause?: string;
  effect?: string;
  severity?: string;
  /** Active periods; an empty list means "always active". */
  periods: { start?: number; end?: number }[];
  entities: RtAlertEntity[];
};

/** Metadata about one upstream feed fetch. */
export type RtFeedMeta = {
  /** Feed header timestamp (when BC Transit generated it), unix ms. */
  feedTs?: number;
  /** When the Worker fetched it from upstream, unix ms. */
  fetchedAt: number;
  /** Served from the last good copy because upstream failed. */
  stale?: boolean;
  /** Served from the bundled sample fixtures (worker mock mode). */
  mock?: boolean;
};

export type RtVehiclesResponse = RtFeedMeta & { v: number; vehicles: RtVehicle[] };
export type RtTripUpdatesResponse = RtFeedMeta & { v: number; tripUpdates: RtTripUpdate[] };
export type RtAlertsResponse = RtFeedMeta & { v: number; alerts: RtAlert[] };

/** GET /rt/all: the three feeds in one round trip. */
export type RtAllResponse = {
  v: number;
  vehicles: RtVehicle[];
  tripUpdates: RtTripUpdate[];
  alerts: RtAlert[];
  meta: Record<RtFeedName, RtFeedMeta | { error: string }>;
};
