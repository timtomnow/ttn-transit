import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './schema';
import {
  createSavedTrip,
  deleteSavedTrip,
  getSettings,
  listSavedTrips,
  restoreSavedTrip,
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
