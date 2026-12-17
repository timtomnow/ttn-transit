import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { db, SCHEMA_VERSION } from './schema';
import {
  createSavedTrip,
  deleteSavedTrip,
  getSettings,
  listSavedTrips,
  moveSavedTrip,
  restoreSavedTrip,
  toggleFavouriteRoute,
  updateSettings,
  type NewSavedTrip,
} from './repo';

const sample: NewSavedTrip = {
  name: '5/15 · Country Club → VIU',
  legs: [
    {
      routeIds: ['5-NAN', '15-NAN'],
      board: { kind: 'stop', stopId: '110517' },
      alight: { kind: 'stop', stopId: '109926' },
    },
  ],
  departure: { kind: 'now' },
  defaultView: 'map',
};

beforeEach(async () => {
  await db.savedTrips.clear();
  await db.settings.clear();
  await db.outbox.clear();
});

describe('settings', () => {
  it('creates defaults with no mode, then persists updates', async () => {
    const s = await getSettings();
    expect(s.mode).toBeUndefined();
    expect(s.pollSeconds).toBe(15);
    await updateSettings({ mode: 'guest', pollSeconds: 30 });
    const s2 = await getSettings();
    expect(s2.mode).toBe('guest');
    expect(s2.pollSeconds).toBe(30);
  });
});

describe('saved trips', () => {
  it('orders by creation and assigns increasing sortOrder', async () => {
    const a = await createSavedTrip(sample);
    const b = await createSavedTrip({ ...sample, name: 'Second' });
    expect(b.sortOrder).toBeGreaterThan(a.sortOrder);
    expect((await listSavedTrips()).map((t) => t.name)).toEqual([sample.name, 'Second']);
  });

  it('soft-deletes and restores', async () => {
    const a = await createSavedTrip(sample);
    await deleteSavedTrip(a.id);
    expect(await listSavedTrips()).toHaveLength(0);
    expect((await db.savedTrips.get(a.id))?.deletedAt).toBeTypeOf('number');
    await restoreSavedTrip(a.id);
    const rows = await listSavedTrips();
    expect(rows).toHaveLength(1);
    expect(rows[0].deletedAt).toBeUndefined();
  });
});

describe('favourite routes', () => {
  it('toggles a route on and off, keeping others', async () => {
    expect((await getSettings()).favouriteRouteIds).toEqual([]);
    expect(await toggleFavouriteRoute('5-NAN')).toBe(true);
    expect(await toggleFavouriteRoute('15-NAN')).toBe(true);
    expect((await getSettings()).favouriteRouteIds).toEqual(['5-NAN', '15-NAN']);
    expect(await toggleFavouriteRoute('5-NAN')).toBe(false);
    expect((await getSettings()).favouriteRouteIds).toEqual(['15-NAN']);
  });

  it('migrates a v1 settings row (no favourites) to v2', async () => {
    db.close();
    await Dexie.delete('ttn-transit');
    const v1 = new Dexie('ttn-transit');
    v1.version(1).stores({ savedTrips: 'id, sortOrder, updatedAt, deletedAt', settings: 'id' });
    await v1.table('settings').put({ id: 'app', accentColor: '#0d9488', pollSeconds: 30, createdAt: 1, updatedAt: 1 });
    v1.close();
    await db.open();
    expect(db.verno).toBe(SCHEMA_VERSION);
    const s = await getSettings();
    expect(s.favouriteRouteIds).toEqual([]);
    expect(s.pollSeconds).toBe(30);
  });
});

describe('sync outbox (v3)', () => {
  it('queues trip changes and synced preferences, but not device-only settings', async () => {
    const a = await createSavedTrip(sample);
    expect((await db.outbox.toArray()).map((e) => e.key)).toEqual([`trip:${a.id}`]);
    await updateSettings({ lastOpenedTripId: a.id, mode: 'guest' });
    expect(await db.outbox.get('settings')).toBeUndefined();
    await updateSettings({ pollSeconds: 60 });
    const s = await getSettings();
    expect(await db.outbox.get('settings')).toEqual({ key: 'settings', updatedAt: s.prefsUpdatedAt });
  });

  it('migrates v2 (trips + settings) to v3: everything queued, prefsUpdatedAt set', async () => {
    db.close();
    await Dexie.delete('ttn-transit');
    const v2 = new Dexie('ttn-transit');
    v2.version(2).stores({ savedTrips: 'id, sortOrder, updatedAt, deletedAt', settings: 'id' });
    await v2.table('settings').put({ id: 'app', accentColor: '#0d9488', pollSeconds: 15, favouriteRouteIds: ['5-NAN'], createdAt: 1, updatedAt: 7 });
    await v2.table('savedTrips').put({ ...sample, id: 't1', sortOrder: 1, createdAt: 1, updatedAt: 3 });
    v2.close();
    await db.open();
    expect(db.verno).toBe(SCHEMA_VERSION);
    expect((await getSettings()).prefsUpdatedAt).toBe(7);
    expect(await db.outbox.toArray()).toEqual([
      { key: 'settings', updatedAt: 7 },
      { key: 'trip:t1', updatedAt: 3 },
    ]);
    // …and on through v4: usage counting on by default, empty queue.
    expect((await getSettings()).shareUsage).toBe(true);
    expect(await db.usageQueue.count()).toBe(0);
  });

  it('migrates v3 to v4: shareUsage on, other settings untouched', async () => {
    db.close();
    await Dexie.delete('ttn-transit');
    const v3 = new Dexie('ttn-transit');
    v3.version(3).stores({ savedTrips: 'id, sortOrder, updatedAt, deletedAt', settings: 'id', outbox: 'key', syncState: 'id' });
    await v3.table('settings').put({ id: 'app', mode: 'guest', accentColor: '#2563eb', pollSeconds: 30, favouriteRouteIds: [], prefsUpdatedAt: 5, createdAt: 1, updatedAt: 7 });
    v3.close();
    await db.open();
    expect(db.verno).toBe(SCHEMA_VERSION);
    expect(await getSettings()).toMatchObject({ mode: 'guest', accentColor: '#2563eb', prefsUpdatedAt: 5, shareUsage: true });
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('reordering saved trips', () => {
  it('moves a trip up and down, and stops at the ends', async () => {
    const a = await createSavedTrip({ ...sample, name: 'A' });
    const b = await createSavedTrip({ ...sample, name: 'B' });
    const c = await createSavedTrip({ ...sample, name: 'C' });
    expect((await listSavedTrips()).map((t) => t.name)).toEqual(['A', 'B', 'C']);
    expect(await moveSavedTrip(c.id, -1)).toBe(true);
    expect((await listSavedTrips()).map((t) => t.name)).toEqual(['A', 'C', 'B']);
    expect(await moveSavedTrip(a.id, -1)).toBe(false);
    expect(await moveSavedTrip(b.id, 1)).toBe(false);
    // Deleted trips don't count as neighbours.
    await deleteSavedTrip(c.id);
    expect(await moveSavedTrip(a.id, 1)).toBe(true);
    expect((await listSavedTrips()).map((t) => t.name)).toEqual(['B', 'A']);
  });
});
