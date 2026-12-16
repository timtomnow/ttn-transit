import Dexie, { type Table } from 'dexie';
import type { AppSettings, SavedTrip } from '@/types';

/** Bump whenever the on-disk shape changes (and add a migration below). */
export const SCHEMA_VERSION = 2;

export class TtnTransitDB extends Dexie {
  savedTrips!: Table<SavedTrip, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    // DB name stays `ttn-transit` even though the app is branded Nansit.
    super('ttn-transit');
    // Index only what we query. `legs` / `departure` are non-indexed nested data.
    this.version(1).stores({
      savedTrips: 'id, sortOrder, updatedAt, deletedAt',
      settings: 'id',
    });
    // v2 (Phase 6): settings gain `favouriteRouteIds`. Same indexes.
    this.version(2)
      .stores({
        savedTrips: 'id, sortOrder, updatedAt, deletedAt',
        settings: 'id',
      })
      .upgrade((tx) =>
        tx
          .table<AppSettings, string>('settings')
          .toCollection()
          .modify((s) => {
            s.favouriteRouteIds ??= [];
          }),
      );
  }
}

export const db = new TtnTransitDB();
