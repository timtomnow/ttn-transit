// Typed CRUD + reactive hooks. Components import from HERE, never from Dexie.
//
// Sync (Phase 10): every change to a trip or to a synced preference also
// queues an outbox entry in the same transaction. The sync engine
// (db/sync.ts) uploads the queue only while signed in; guests just keep a
// small queue (one entry per trip) that is never sent.

import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './schema';
import { newId } from '@/lib/id';
import type { AppSettings, SavedTrip, SyncedPrefs, SyncState } from '@/types';

const now = () => Date.now();
/** A new version stamp, always later than `prev` (two edits in one millisecond stay ordered). */
const bump = (prev: number) => Math.max(now(), prev + 1);

export const SETTINGS_KEY = 'settings';
export const tripKey = (id: string) => `trip:${id}`;

const SYNCED_PREF_KEYS: readonly (keyof SyncedPrefs)[] = ['accentColor', 'pollSeconds', 'favouriteRouteIds'];

// ───────── Settings (singleton) ─────────

export const DEFAULT_ACCENT = '#0d9488'; // teal

export function defaultSettings(): AppSettings {
  const t = now();
  return {
    id: 'app',
    accentColor: DEFAULT_ACCENT,
    pollSeconds: 15,
    favouriteRouteIds: [],
    // 0 = "never chosen", so an account's saved preferences win over defaults.
    prefsUpdatedAt: 0,
    shareUsage: true,
    createdAt: t,
    updatedAt: t,
  };
}

/** Returns the settings row, creating it with defaults on first use. */
export async function getSettings(): Promise<AppSettings> {
  const existing = await db.settings.get('app');
  if (existing) return existing;
  const fresh = defaultSettings();
  await db.settings.put(fresh);
  return fresh;
}

export type SettingsPatch = Partial<Omit<AppSettings, 'id' | 'createdAt' | 'updatedAt' | 'prefsUpdatedAt'>>;

/** Save settings. Changing a synced preference queues it for upload. */
export async function updateSettings(patch: SettingsPatch): Promise<void> {
  await db.transaction('rw', db.settings, db.outbox, async () => {
    const current = await getSettings();
    const next: AppSettings = { ...current, ...patch, updatedAt: bump(current.updatedAt) };
    if (SYNCED_PREF_KEYS.some((k) => k in patch)) {
      const t = bump(current.prefsUpdatedAt);
      next.prefsUpdatedAt = t;
      await db.outbox.put({ key: SETTINGS_KEY, updatedAt: t });
    }
    await db.settings.put(next);
  });
}

/**
 * Reactive settings. `undefined` while loading. Before the row exists it
 * returns defaults (with no `mode`), so the Welcome screen shows.
 */
export function useSettings(): AppSettings | undefined {
  return useLiveQuery(async () => (await db.settings.get('app')) ?? defaultSettings(), []);
}

// ───────── Favourite routes ─────────

/** Star or unstar a route. Returns whether it's now a favourite. */
export async function toggleFavouriteRoute(routeId: string): Promise<boolean> {
  return db.transaction('rw', db.settings, db.outbox, async () => {
    const favs = (await getSettings()).favouriteRouteIds ?? [];
    const on = !favs.includes(routeId);
    await updateSettings({ favouriteRouteIds: on ? [...favs, routeId] : favs.filter((id) => id !== routeId) });
    return on;
  });
}

/** Reactive favourite route ids (empty while loading). */
export function useFavouriteRouteIds(): readonly string[] {
  return useSettings()?.favouriteRouteIds ?? NO_FAVOURITES;
}
const NO_FAVOURITES: readonly string[] = [];

// ───────── Saved trips ─────────

export type NewSavedTrip = Omit<
  SavedTrip,
  'id' | 'sortOrder' | 'createdAt' | 'updatedAt' | 'deletedAt'
>;

/** Write a trip and queue it for upload. Call inside a rw transaction on savedTrips + outbox. */
async function putTrip(trip: SavedTrip): Promise<void> {
  await db.savedTrips.put(trip);
  await db.outbox.put({ key: tripKey(trip.id), updatedAt: trip.updatedAt });
}

/** Live (non-deleted) trips, in the user's order. */
export async function listSavedTrips(): Promise<SavedTrip[]> {
  const rows = await db.savedTrips.orderBy('sortOrder').toArray();
  return rows.filter((t) => t.deletedAt == null);
}

export function useSavedTrips(): SavedTrip[] | undefined {
  return useLiveQuery(listSavedTrips, []);
}

export function useSavedTrip(id: string | undefined): SavedTrip | null | undefined {
  return useLiveQuery(async () => {
    if (!id) return null;
    const row = await db.savedTrips.get(id);
    return row && row.deletedAt == null ? row : null;
  }, [id]);
}

export async function createSavedTrip(input: NewSavedTrip): Promise<SavedTrip> {
  return db.transaction('rw', db.savedTrips, db.outbox, async () => {
    const t = now();
    const last = await db.savedTrips.orderBy('sortOrder').last();
    const trip: SavedTrip = {
      ...input,
      id: newId(),
      sortOrder: (last?.sortOrder ?? 0) + 1,
      createdAt: t,
      updatedAt: t,
    };
    await putTrip(trip);
    return trip;
  });
}

export async function updateSavedTrip(
  id: string,
  patch: Partial<Omit<SavedTrip, 'id' | 'createdAt' | 'updatedAt'>>,
): Promise<void> {
  await db.transaction('rw', db.savedTrips, db.outbox, async () => {
    const row = await db.savedTrips.get(id);
    if (row) await putTrip({ ...row, ...patch, updatedAt: bump(row.updatedAt) });
  });
}

/** Swap a trip with its neighbour in the user's order. Returns false at either end. */
export async function moveSavedTrip(id: string, direction: -1 | 1): Promise<boolean> {
  return db.transaction('rw', db.savedTrips, db.outbox, async () => {
    const trips = await listSavedTrips();
    const i = trips.findIndex((t) => t.id === id);
    const j = i + direction;
    if (i < 0 || j < 0 || j >= trips.length) return false;
    await putTrip({ ...trips[i], sortOrder: trips[j].sortOrder, updatedAt: bump(trips[i].updatedAt) });
    await putTrip({ ...trips[j], sortOrder: trips[i].sortOrder, updatedAt: bump(trips[j].updatedAt) });
    return true;
  });
}

/** Soft delete (kept for sync). Use `restoreSavedTrip` for undo. */
export async function deleteSavedTrip(id: string): Promise<void> {
  await updateSavedTrip(id, { deletedAt: now() });
}

export async function restoreSavedTrip(id: string): Promise<void> {
  await db.transaction('rw', db.savedTrips, db.outbox, async () => {
    const row = await db.savedTrips.get(id);
    if (!row) return;
    const restored: SavedTrip = { ...row, updatedAt: bump(row.updatedAt) };
    delete restored.deletedAt;
    await putTrip(restored);
  });
}

// ───────── Account data on this device (Phase 10) ─────────

export async function getSyncState(): Promise<SyncState> {
  return (await db.syncState.get('state')) ?? { id: 'state' };
}

export function useSyncState(): SyncState | undefined {
  return useLiveQuery(getSyncState, []);
}

/** Number of changes waiting to upload (reactive). */
export function useOutboxCount(): number | undefined {
  return useLiveQuery(() => db.outbox.count(), []);
}

/** True if this device has any saved (non-deleted) trip. */
export async function hasLocalTrips(): Promise<boolean> {
  return (await listSavedTrips()).length > 0;
}

/**
 * Log-out "Remove from this device" / login "Don't bring them": deletes the
 * trips and favourites stored here and forgets which account owned them.
 * Accent and refresh interval stay (they say nothing about the person).
 */
export async function clearLocalAccountData(): Promise<void> {
  await db.transaction('rw', [db.savedTrips, db.outbox, db.syncState, db.settings], async () => {
    await db.savedTrips.clear();
    await db.outbox.clear();
    await db.syncState.put({ id: 'state' });
    const s = await getSettings();
    await db.settings.put({ ...s, favouriteRouteIds: [], lastOpenedTripId: undefined, prefsUpdatedAt: 0, updatedAt: now() });
  });
}

/** Log-out "Keep on this device": the data stays as guest data. */
export async function releaseLocalAccountData(): Promise<void> {
  await db.syncState.put({ id: 'state' });
}
