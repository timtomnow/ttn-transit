import { describe, expect, it } from 'vitest';
import { parseTs, rowToTrip, tripToRow } from './remote';
import type { SavedTrip } from '@/types';

const trip: SavedTrip = {
  id: '0b6f1c1e-2c43-4b8e-9d0a-5c1f6e3b9a77',
  name: '5/15 · Country Club → VIU',
  legs: [{ routeIds: ['5-NAN', '15-NAN'], board: { kind: 'stop', stopId: '110517' }, alight: { kind: 'stop', stopId: '109926' } }],
  departure: { kind: 'fixed', time: '08:15', days: [1, 2, 3, 4, 5] },
  defaultView: 'linear',
  sortOrder: 3,
  createdAt: 1765900000000,
  updatedAt: 1765900005000,
};

describe('Supabase row mapping', () => {
  it('round-trips a trip (no deletedAt → null → absent)', () => {
    const row = tripToRow(trip, 'u1');
    expect(row).toMatchObject({ user_id: 'u1', default_view: 'linear', deleted_at: null, sort_order: 3 });
    expect(rowToTrip(row)).toEqual(trip);
  });

  it('keeps deletions and reads bigint columns sent as strings', () => {
    const row = { ...tripToRow({ ...trip, deletedAt: 1765900009000 }, 'u1'), updated_at: '1765900009000' as unknown as number };
    const back = rowToTrip(row);
    expect(back.deletedAt).toBe(1765900009000);
    expect(back.updatedAt).toBe(1765900009000);
  });

  it('only ever stores route and stop ids from the trip', () => {
    const json = JSON.stringify(tripToRow(trip, 'u1'));
    expect(json).not.toMatch(/tripId|shapeId|serviceId|patternId/);
  });

  it('parses Postgres timestamps with microseconds', () => {
    expect(parseTs('2026-12-16T22:01:02.123456+00:00')).toBe(Date.UTC(2026, 11, 16, 22, 1, 2, 123));
    expect(parseTs('2026-12-16T22:01:02+00:00')).toBe(Date.UTC(2026, 11, 16, 22, 1, 2));
  });
});
