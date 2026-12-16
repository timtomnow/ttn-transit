// Two-way sync between this device (Dexie, always the source of truth for the
// UI) and the signed-in account (Phase 10).
//
//   pull  → rows changed on the server since our cursor; a remote row replaces
//           the local one only if its `updatedAt` is newer.
//   push  → everything in the outbox; the server ignores anything older than
//           what it has (supabase/migrations: sync_guard), so "newest edit
//           wins" holds on both sides.
//
// Trips sync whole (soft deletes included). Preferences sync as one unit
// (accent, poll interval, favourites) versioned by `prefsUpdatedAt`; the
// device-only settings (mode, last opened trip, theme) never leave the device.
//
// The server is reached through `SyncRemote`, so tests use an in-memory fake
// and the app uses Supabase (lib/supabase/remote.ts).

import { useSyncExternalStore } from 'react';
import { db } from './schema';
import { getSettings, getSyncState, listSavedTrips, SETTINGS_KEY, tripKey } from './repo';
import type { SavedTrip, SyncedPrefs, SyncState } from '@/types';

export type RemotePrefs = SyncedPrefs & { updatedAt: number };

export interface SyncRemote {
  /** Trips changed since `cursor` (all trips when unset), plus the new cursor. */
  pullTrips(cursor: string | undefined): Promise<{ trips: SavedTrip[]; cursor: string | undefined }>;
  pushTrips(trips: SavedTrip[]): Promise<void>;
  pullPrefs(): Promise<RemotePrefs | null>;
  pushPrefs(prefs: RemotePrefs): Promise<void>;
}

const PUSH_BATCH = 100;

function prefsOf(s: { accentColor: string; pollSeconds: SyncedPrefs['pollSeconds']; favouriteRouteIds: string[] }): SyncedPrefs {
  return { accentColor: s.accentColor, pollSeconds: s.pollSeconds, favouriteRouteIds: [...s.favouriteRouteIds] };
}

async function patchState(patch: Partial<SyncState>): Promise<void> {
  const s = await getSyncState();
  await db.syncState.put({ ...s, ...patch, id: 'state' });
}

// ───────── Whose data is on this device ─────────

/** True when the data on this device isn't (yet) linked to `userId`. */
export async function needsAdoption(userId: string): Promise<boolean> {
  return (await getSyncState()).ownerId !== userId;
}

/** True when adopting should ask "bring my trips into my account?" first. */
export async function adoptionNeedsQuestion(): Promise<boolean> {
  const s = await getSettings();
  return (await listSavedTrips()).length > 0 || s.favouriteRouteIds.length > 0;
}

/**
 * Link this device's data to the account `userId`.
 *   bringIn = true:  upload the trips here into the account; favourites are
 *                    merged with the account's; accent / interval follow the
 *                    account if it has them.
 *   bringIn = false: remove the trips and favourites here; the account's
 *                    arrive on the next pull.
 */
export async function adoptLocalData(remote: SyncRemote, userId: string, bringIn: boolean): Promise<void> {
  const remotePrefs = bringIn ? await remote.pullPrefs() : null;
  await db.transaction('rw', [db.savedTrips, db.outbox, db.syncState, db.settings], async () => {
    const s = await getSettings();
    await db.outbox.clear();
    if (!bringIn) {
      await db.savedTrips.clear();
      await db.settings.put({ ...s, favouriteRouteIds: [], lastOpenedTripId: undefined, prefsUpdatedAt: 0, updatedAt: Date.now() });
    } else {
      for (const t of await listSavedTrips()) await db.outbox.put({ key: tripKey(t.id), updatedAt: t.updatedAt });
      if (remotePrefs) {
        const t = Date.now();
        const favs = [...remotePrefs.favouriteRouteIds];
        for (const id of s.favouriteRouteIds) if (!favs.includes(id)) favs.push(id);
        await db.settings.put({
          ...s,
          accentColor: remotePrefs.accentColor,
          pollSeconds: remotePrefs.pollSeconds,
          favouriteRouteIds: favs,
          prefsUpdatedAt: t,
          updatedAt: t,
        });
        await db.outbox.put({ key: SETTINGS_KEY, updatedAt: t });
      } else if (s.prefsUpdatedAt > 0) {
        await db.outbox.put({ key: SETTINGS_KEY, updatedAt: s.prefsUpdatedAt });
      }
    }
    await db.syncState.put({ id: 'state', ownerId: userId });
  });
}

// ───────── One sync pass ─────────

export type SyncResult = { pulled: number; pushed: number };

/** Pull then push. The device must already belong to `userId` (see adoptLocalData). */
export async function syncOnce(remote: SyncRemote, userId: string): Promise<SyncResult> {
  const state = await getSyncState();
  if (state.ownerId !== userId) throw new Error('This device’s data isn’t linked to this account yet');

  // 1. Pull trips.
  const { trips: incoming, cursor } = await remote.pullTrips(state.tripsCursor);
  let pulled = 0;
  await db.transaction('rw', db.savedTrips, db.outbox, async () => {
    for (const r of incoming) {
      const local = await db.savedTrips.get(r.id);
      if (!local || r.updatedAt > local.updatedAt) {
        await db.savedTrips.put(r);
        const queued = await db.outbox.get(tripKey(r.id));
        if (queued && queued.updatedAt <= r.updatedAt) await db.outbox.delete(tripKey(r.id));
        pulled++;
      } else if (local.updatedAt > r.updatedAt && !(await db.outbox.get(tripKey(r.id)))) {
        await db.outbox.put({ key: tripKey(r.id), updatedAt: local.updatedAt });
      }
    }
  });
  if (cursor && cursor !== state.tripsCursor) await patchState({ tripsCursor: cursor });

  // 2. Pull preferences.
  const rp = await remote.pullPrefs();
  await db.transaction('rw', db.settings, db.outbox, async () => {
    const s = await getSettings();
    if (rp && rp.updatedAt > s.prefsUpdatedAt) {
      await db.settings.put({ ...s, ...prefsOf(rp), prefsUpdatedAt: rp.updatedAt, updatedAt: Date.now() });
      const queued = await db.outbox.get(SETTINGS_KEY);
      if (queued && queued.updatedAt <= rp.updatedAt) await db.outbox.delete(SETTINGS_KEY);
      pulled++;
    } else if (s.prefsUpdatedAt > (rp?.updatedAt ?? 0) && !(await db.outbox.get(SETTINGS_KEY))) {
      await db.outbox.put({ key: SETTINGS_KEY, updatedAt: s.prefsUpdatedAt });
    }
  });

  // 3. Push the outbox. An entry is removed only if the row hasn't changed
  //    again since we read it, so an edit made mid-upload goes next time.
  let pushed = 0;
  const queue = await db.outbox.toArray();
  const tripEntries = queue.filter((e) => e.key.startsWith('trip:'));
  for (let i = 0; i < tripEntries.length; i += PUSH_BATCH) {
    const batch = tripEntries.slice(i, i + PUSH_BATCH);
    const rows = (await db.savedTrips.bulkGet(batch.map((e) => e.key.slice(5)))).filter(
      (t): t is SavedTrip => t != null,
    );
    if (rows.length) await remote.pushTrips(rows);
    pushed += rows.length;
    const sent = new Map(rows.map((t) => [tripKey(t.id), t.updatedAt]));
    await db.transaction('rw', db.outbox, async () => {
      for (const e of batch) {
        const cur = await db.outbox.get(e.key);
        // Missing rows (cleared locally) are simply dropped from the queue.
        if (cur && (!sent.has(e.key) || cur.updatedAt <= (sent.get(e.key) ?? 0))) await db.outbox.delete(e.key);
      }
    });
  }
  if (queue.some((e) => e.key === SETTINGS_KEY)) {
    const s = await getSettings();
    if (s.prefsUpdatedAt > 0) {
      await remote.pushPrefs({ ...prefsOf(s), updatedAt: s.prefsUpdatedAt });
      pushed++;
    }
    await db.transaction('rw', db.outbox, async () => {
      const cur = await db.outbox.get(SETTINGS_KEY);
      if (cur && cur.updatedAt <= s.prefsUpdatedAt) await db.outbox.delete(SETTINGS_KEY);
    });
  }

  await patchState({ lastSyncedAt: Date.now() });
  return { pulled, pushed };
}

// ───────── Status for the UI (one shared, coalesced runner) ─────────

export type SyncStatus = { phase: 'idle' | 'syncing' | 'error'; error?: string };

let status: SyncStatus = { phase: 'idle' };
const listeners = new Set<() => void>();
let running: Promise<void> | null = null;

function setStatus(next: SyncStatus) {
  status = next;
  for (const l of listeners) l();
}

/** Run a sync now; overlapping calls share one run. Never throws (see status). */
export function runSync(remote: SyncRemote, userId: string): Promise<void> {
  running ??= (async () => {
    setStatus({ phase: 'syncing' });
    try {
      await syncOnce(remote, userId);
      setStatus({ phase: 'idle' });
    } catch (e) {
      setStatus({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
    } finally {
      running = null;
    }
  })();
  return running;
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
  );
}
