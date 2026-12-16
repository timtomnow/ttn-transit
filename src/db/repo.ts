// Typed CRUD + reactive hooks. Components import from HERE, never from Dexie.

import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './schema';
import { newId } from '@/lib/id';
import type { AppSettings, SavedTrip } from '@/types';

const now = () => Date.now();

// ───────── Settings (singleton) ─────────

export const DEFAULT_ACCENT = '#0d9488'; // teal

function defaultSettings(): AppSettings {
  const t = now();
  return {
    id: 'app',
    accentColor: DEFAULT_ACCENT,
    pollSeconds: 15,
    favouriteRouteIds: [],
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

export async function updateSettings(
  patch: Partial<Omit<AppSettings, 'id' | 'createdAt' | 'updatedAt'>>,
): Promise<void> {
  const current = await getSettings();
  await db.settings.put({ ...current, ...patch, updatedAt: now() });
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
  return db.transaction('rw', db.settings, async () => {
    const s = await getSettings();
    const favs = s.favouriteRouteIds ?? [];
    const on = !favs.includes(routeId);
    await db.settings.put({
      ...s,
      favouriteRouteIds: on ? [...favs, routeId] : favs.filter((id) => id !== routeId),
      updatedAt: now(),
    });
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
  const t = now();
  const last = await db.savedTrips.orderBy('sortOrder').last();
  const trip: SavedTrip = {
    ...input,
    id: newId(),
    sortOrder: (last?.sortOrder ?? 0) + 1,
    createdAt: t,
    updatedAt: t,
  };
  await db.savedTrips.add(trip);
  return trip;
}

export async function updateSavedTrip(
  id: string,
  patch: Partial<Omit<SavedTrip, 'id' | 'createdAt' | 'updatedAt'>>,
): Promise<void> {
  await db.savedTrips.update(id, { ...patch, updatedAt: now() });
}

/** Swap a trip with its neighbour in the user's order. Returns false at either end. */
export async function moveSavedTrip(id: string, direction: -1 | 1): Promise<boolean> {
  return db.transaction('rw', db.savedTrips, async () => {
    const trips = await listSavedTrips();
    const i = trips.findIndex((t) => t.id === id);
    const j = i + direction;
    if (i < 0 || j < 0 || j >= trips.length) return false;
    const t = now();
    await db.savedTrips.update(trips[i].id, { sortOrder: trips[j].sortOrder, updatedAt: t });
    await db.savedTrips.update(trips[j].id, { sortOrder: trips[i].sortOrder, updatedAt: t });
    return true;
  });
}

/** Soft delete (kept for sync). Use `restoreSavedTrip` for undo. */
export async function deleteSavedTrip(id: string): Promise<void> {
  const t = now();
  await db.savedTrips.update(id, { deletedAt: t, updatedAt: t });
}

export async function restoreSavedTrip(id: string): Promise<void> {
  const row = await db.savedTrips.get(id);
  if (!row) return;
  const restored: SavedTrip = { ...row, updatedAt: now() };
  delete restored.deletedAt;
  await db.savedTrips.put(restored);
}
