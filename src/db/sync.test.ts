import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './schema';
import {
  createSavedTrip,
  deleteSavedTrip,
  getSettings,
  listSavedTrips,
  toggleFavouriteRoute,
  updateSavedTrip,
  updateSettings,
  type NewSavedTrip,
} from './repo';
import { adoptionNeedsQuestion, adoptLocalData, needsAdoption, syncOnce, type RemotePrefs, type SyncRemote } from './sync';
import type { SavedTrip } from '@/types';

/** In-memory server with the same rules as supabase/migrations (newest wins, server clock cursor). */
class FakeRemote implements SyncRemote {
  trips = new Map<string, SavedTrip & { serverAt: number }>();
  prefs: RemotePrefs | null = null;
  clock = 0;
  pushes = 0;

  async pullTrips(cursor: string | undefined) {
    const since = cursor ? Number(cursor) : -1;
    const rows = [...this.trips.values()].filter((t) => t.serverAt > since).sort((a, b) => a.serverAt - b.serverAt);
    const out = rows.map((r) => {
      const t: Partial<typeof r> = structuredClone(r);
      delete t.serverAt;
      return t as SavedTrip;
    });
    return { trips: out, cursor: rows.length ? String(rows[rows.length - 1].serverAt) : cursor };
  }
  async pushTrips(trips: SavedTrip[]) {
    this.pushes++;
    for (const t of trips) {
      const cur = this.trips.get(t.id);
      if (cur && t.updatedAt < cur.updatedAt) continue;
      this.trips.set(t.id, { ...structuredClone(t), serverAt: ++this.clock });
    }
  }
  async pullPrefs() {
    return this.prefs && structuredClone(this.prefs);
  }
  async pushPrefs(p: RemotePrefs) {
    if (this.prefs && p.updatedAt < this.prefs.updatedAt) return;
    this.prefs = structuredClone(p);
  }
  /** Another device saves a trip straight to the server. */
  otherDevice(t: SavedTrip) {
    this.trips.set(t.id, { ...structuredClone(t), serverAt: ++this.clock });
  }
}

const U = 'user-1';
const sample: NewSavedTrip = {
  name: 'Work',
  legs: [{ routeIds: ['5-NAN'], board: { kind: 'stop', stopId: '110517' }, alight: { kind: 'stop', stopId: '109926' } }],
  departure: { kind: 'now' },
  defaultView: 'map',
};

let remote: FakeRemote;
beforeEach(async () => {
  await Promise.all([db.savedTrips.clear(), db.settings.clear(), db.outbox.clear(), db.syncState.clear()]);
  remote = new FakeRemote();
});

describe('adopting this device’s data', () => {
  it('asks only when there are trips or favourites here', async () => {
    expect(await needsAdoption(U)).toBe(true);
    expect(await adoptionNeedsQuestion()).toBe(false);
    await toggleFavouriteRoute('5-NAN');
    expect(await adoptionNeedsQuestion()).toBe(true);
  });

  it('bring in: uploads guest trips and merges favourites with the account', async () => {
    await createSavedTrip(sample);
    await toggleFavouriteRoute('5-NAN');
    remote.prefs = { accentColor: '#e11d48', pollSeconds: 30, favouriteRouteIds: ['40-NAN'], updatedAt: 1 };
    await adoptLocalData(remote, U, true);
    expect(await needsAdoption(U)).toBe(false);
    await syncOnce(remote, U);
    expect([...remote.trips.values()].map((t) => t.name)).toEqual(['Work']);
    expect(remote.prefs?.favouriteRouteIds).toEqual(['40-NAN', '5-NAN']);
    const s = await getSettings();
    expect(s.accentColor).toBe('#e11d48');
    expect(s.pollSeconds).toBe(30);
    expect(await db.outbox.count()).toBe(0);
  });

  it('don’t bring in: removes guest trips and takes the account’s', async () => {
    await createSavedTrip({ ...sample, name: 'Guest trip' });
    await toggleFavouriteRoute('5-NAN');
    remote.otherDevice({ ...sample, id: 'r1', name: 'Account trip', sortOrder: 1, createdAt: 1, updatedAt: 1 });
    remote.prefs = { accentColor: '#e11d48', pollSeconds: 60, favouriteRouteIds: ['40-NAN'], updatedAt: 1 };
    await adoptLocalData(remote, U, false);
    await syncOnce(remote, U);
    expect((await listSavedTrips()).map((t) => t.name)).toEqual(['Account trip']);
    expect((await getSettings()).favouriteRouteIds).toEqual(['40-NAN']);
    expect(remote.trips.size).toBe(1);
  });

  it('refuses to sync data that belongs to nobody yet', async () => {
    await expect(syncOnce(remote, U)).rejects.toThrow();
  });
});

describe('syncOnce', () => {
  beforeEach(async () => {
    await adoptLocalData(remote, U, true);
  });

  it('pushes new, edited and deleted trips, then has nothing left to send', async () => {
    const a = await createSavedTrip(sample);
    const b = await createSavedTrip({ ...sample, name: 'Gym' });
    expect(await syncOnce(remote, U)).toMatchObject({ pushed: 2 });
    await updateSavedTrip(a.id, { name: 'Work (new)' });
    await deleteSavedTrip(b.id);
    await syncOnce(remote, U);
    expect(remote.trips.get(a.id)?.name).toBe('Work (new)');
    expect(remote.trips.get(b.id)?.deletedAt).toBeTypeOf('number');
    const pushes = remote.pushes;
    expect(await syncOnce(remote, U)).toMatchObject({ pushed: 0 });
    expect(remote.pushes).toBe(pushes);
  });

  it('pulls trips from another device, including deletions', async () => {
    remote.otherDevice({ ...sample, id: 'x', name: 'From phone', sortOrder: 1, createdAt: 1, updatedAt: 5 });
    await syncOnce(remote, U);
    expect((await listSavedTrips()).map((t) => t.name)).toEqual(['From phone']);
    remote.otherDevice({ ...sample, id: 'x', name: 'From phone', sortOrder: 1, createdAt: 1, updatedAt: 6, deletedAt: 6 });
    await syncOnce(remote, U);
    expect(await listSavedTrips()).toEqual([]);
  });

  it('newest edit wins in both directions', async () => {
    const a = await createSavedTrip(sample);
    await syncOnce(remote, U);
    // Server has a newer edit than this device: the device takes it and drops its queued older edit.
    await updateSavedTrip(a.id, { name: 'Older local edit' });
    const localAt = (await db.savedTrips.get(a.id))!.updatedAt;
    remote.otherDevice({ ...(await db.savedTrips.get(a.id))!, name: 'Newer remote edit', updatedAt: localAt + 1000 });
    await syncOnce(remote, U);
    expect((await db.savedTrips.get(a.id))?.name).toBe('Newer remote edit');
    expect(remote.trips.get(a.id)?.name).toBe('Newer remote edit');
    // Device is newer than the server: the device's edit is uploaded.
    remote.otherDevice({ ...(await db.savedTrips.get(a.id))!, name: 'Stale remote', updatedAt: 1 });
    await updateSavedTrip(a.id, { name: 'Fresh local' });
    await syncOnce(remote, U);
    expect(remote.trips.get(a.id)?.name).toBe('Fresh local');
    expect((await db.savedTrips.get(a.id))?.name).toBe('Fresh local');
  });

  it('keeps an edit made while an upload is in flight queued for next time', async () => {
    const a = await createSavedTrip(sample);
    const push = remote.pushTrips.bind(remote);
    remote.pushTrips = async (trips) => {
      await push(trips);
      remote.pushTrips = push;
      await updateSavedTrip(a.id, { name: 'Edited mid-upload' });
    };
    await syncOnce(remote, U);
    expect(await db.outbox.count()).toBe(1);
    await syncOnce(remote, U);
    expect(remote.trips.get(a.id)?.name).toBe('Edited mid-upload');
    expect(await db.outbox.count()).toBe(0);
  });

  it('syncs favourites, accent and interval, but never device-only settings', async () => {
    await toggleFavouriteRoute('15-NAN');
    await updateSettings({ accentColor: '#2563eb' });
    await syncOnce(remote, U);
    expect(remote.prefs).toMatchObject({ accentColor: '#2563eb', favouriteRouteIds: ['15-NAN'] });
    const before = remote.prefs!.updatedAt;
    // Opening a trip changes only device-only settings: nothing to upload.
    await updateSettings({ lastOpenedTripId: 'abc', mode: 'account' });
    expect(await db.outbox.count()).toBe(0);
    await syncOnce(remote, U);
    expect(remote.prefs!.updatedAt).toBe(before);
    expect(remote.prefs).not.toHaveProperty('lastOpenedTripId');
    // Another device changes the interval later: it arrives here.
    remote.prefs = { ...remote.prefs!, pollSeconds: 60, updatedAt: before + 1000 };
    await syncOnce(remote, U);
    expect((await getSettings()).pollSeconds).toBe(60);
    expect((await getSettings()).lastOpenedTripId).toBe('abc');
  });
});
