// All entity types: one source of truth (see plan.md §5.3).
//
// RULE: user data stores only stable GTFS identifiers, `route_id` and `stop_id`.
// Never persist trip_id / shape_id / service_id / pattern ids: they change
// whenever BC Transit regenerates the feed.

import type { UsageEvent } from '@/data/usageEvents';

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
  /** 1–3 buses (Phase 12: a trip with transfers). */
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
  /**
   * When a *synced* preference (accent, poll interval, favourites) last
   * changed. Sync compares this, not `updatedAt`, so device-only changes
   * (mode, last opened trip) never overwrite another device's preferences.
   * Added in DB v3 (Phase 10).
   */
  prefsUpdatedAt: number;
  /**
   * "Share anonymous usage counts" (Phase 10B). On by default; device-only,
   * never synced. Added in DB v4.
   */
  shareUsage: boolean;
  createdAt: number;
  updatedAt: number;
};

/** The preferences that sync with an account (Phase 10). */
export type SyncedPrefs = Pick<AppSettings, 'accentColor' | 'pollSeconds' | 'favouriteRouteIds'>;

/**
 * A local change waiting to upload (DB v3). `key` is `trip:<id>` or
 * `settings`; `updatedAt` is the row's version when it was queued, so an edit
 * made during an upload stays queued.
 */
export type OutboxEntry = { key: string; updatedAt: number };

/** Sync bookkeeping, singleton row id 'state' (DB v3). Nothing personal. */
export type SyncState = {
  id: 'state';
  /**
   * The account the trips on this device belong to (Supabase user id), or
   * unset for guest data. Used to ask "bring my trips in?" on login.
   */
  ownerId?: string;
  /** Server time of the newest trip change already pulled (ISO string). */
  tripsCursor?: string;
  /** Unix ms of the last successful sync. */
  lastSyncedAt?: number;
};

/**
 * An anonymous counter increment waiting to be sent (DB v4, Phase 10B).
 * `key` joins every field except `n`, so repeats of the same event in the
 * same hour merge into one row.
 */
export type UsageQueued = UsageEvent & { key: string };

/** Usage bookkeeping, singleton row id 'state' (DB v4). Never sent. */
export type UsageState = {
  id: 'state';
  /** `first_open` already counted on this device. */
  firstOpenSent?: boolean;
  /** Last local day / ISO week / month already counted as active. */
  day?: string;
  week?: string;
  month?: string;
  /** Last local day the guest/account split was counted. */
  modeDay?: string;
  /**
   * The admin has logged in on this device: its counts are marked as admin
   * use (testing) so the dashboard can leave them out. Sticky until cleared
   * in Settings.
   */
  adminDevice?: boolean;
};
