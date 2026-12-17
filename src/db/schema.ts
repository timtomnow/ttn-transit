import Dexie, { type Table } from 'dexie';
import type { AppSettings, OutboxEntry, SavedTrip, SyncState, UsageQueued, UsageState } from '@/types';

/** Bump whenever the on-disk shape changes (and add a migration below). */
export const SCHEMA_VERSION = 4;

export class TtnTransitDB extends Dexie {
  savedTrips!: Table<SavedTrip, string>;
  settings!: Table<AppSettings, string>;
  outbox!: Table<OutboxEntry, string>;
  syncState!: Table<SyncState, string>;
  usageQueue!: Table<UsageQueued, string>;
  usageState!: Table<UsageState, string>;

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
    // v3 (Phase 10, sync): an outbox of changes waiting to upload, sync
    // bookkeeping, and settings.prefsUpdatedAt. Every existing trip and the
    // settings row are queued, so "bring my trips into my account" uploads
    // them all (the queue is only sent once signed in).
    this.version(3)
      .stores({
        savedTrips: 'id, sortOrder, updatedAt, deletedAt',
        settings: 'id',
        outbox: 'key',
        syncState: 'id',
      })
      .upgrade(async (tx) => {
        await tx
          .table<AppSettings, string>('settings')
          .toCollection()
          .modify((s) => {
            s.prefsUpdatedAt ??= s.updatedAt;
          });
        const trips = await tx.table<SavedTrip, string>('savedTrips').toArray();
        const settings = await tx.table<AppSettings, string>('settings').get('app');
        const entries: OutboxEntry[] = trips.map((t) => ({ key: `trip:${t.id}`, updatedAt: t.updatedAt }));
        if (settings) entries.push({ key: 'settings', updatedAt: settings.prefsUpdatedAt });
        await tx.table<OutboxEntry, string>('outbox').bulkPut(entries);
      });
    // v4 (Phase 10B, anonymous usage counts): a queue of counter increments
    // waiting to be sent, once-per-period bookkeeping, and the
    // settings.shareUsage switch (on by default).
    this.version(4)
      .stores({
        savedTrips: 'id, sortOrder, updatedAt, deletedAt',
        settings: 'id',
        outbox: 'key',
        syncState: 'id',
        usageQueue: 'key',
        usageState: 'id',
      })
      .upgrade((tx) =>
        tx
          .table<AppSettings, string>('settings')
          .toCollection()
          .modify((s) => {
            s.shareUsage ??= true;
          }),
      );
  }
}

export const db = new TtnTransitDB();
