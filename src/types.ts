// All entity types: one source of truth (see plan.md §5.3).
//
// RULE: user data stores only stable GTFS identifiers, `route_id` and `stop_id`.
// Never persist trip_id / shape_id / service_id / pattern ids: they change
// whenever BC Transit regenerates the feed.

/** A boarding or alighting point on a leg. */
export type StopChoice =
  | { kind: 'stop'; stopId: string }
  /** Reserved for later (plan.md §8 #1): "somewhere between timed stops X and Y". */
  | { kind: 'between'; fromStopId: string; toStopId: string };

/** One step of a trip. `routeIds` is an either/or group, e.g. ['5-NAN', '15-NAN']. */
export type TripLeg = {
  routeIds: string[];
  board: StopChoice;
  alight: StopChoice;
};

export type Departure =
  | { kind: 'now' }
  | {
      kind: 'fixed';
      /** Local time in America/Vancouver, 'HH:MM' (24h). */
      time: string;
      /** Days of week, 0 = Sunday … 6 = Saturday. */
      days: number[];
      windowMin?: number;
    };

export type TripView = 'map' | 'linear';

export type SavedTrip = {
  id: string;
  name: string;
  /** Length 1 until Phase 12 (multi-step trips). */
  legs: TripLeg[];
  departure: Departure;
  defaultView: TripView;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  /** Soft delete, so Phase 10 sync can propagate deletions. */
  deletedAt?: number;
};

export type AppMode = 'guest' | 'account';

export type PollSeconds = 15 | 30 | 60;

/** Singleton row, id 'app'. Theme lives in localStorage (see app/theme.tsx). */
export type AppSettings = {
  id: 'app';
  /** Unset until the user picks guest/login on the Welcome screen. */
  mode?: AppMode;
  accentColor: string;
  pollSeconds: PollSeconds;
  lastOpenedTripId?: string;
  /**
   * Starred routes (route_id only: stable across feeds), shown first in
   * Explore. Kept in the order they were added; the UI sorts them by route
   * number. Added in DB v2.
   */
  favouriteRouteIds: string[];
  createdAt: number;
  updatedAt: number;
};
