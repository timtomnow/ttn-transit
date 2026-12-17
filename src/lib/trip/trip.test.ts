import { beforeAll, describe, expect, it } from 'vitest';
import type { RouteFile, RouteInfo, StopInfo } from '@/data/types';
import type { SavedTrip } from '@/types';
import type { Dataset } from '../../../scripts/gtfs/buildDataset';
import { sampleData } from '@/test/sampleData';
import {
  alightItems,
  autoTripName,
  boardSections,
  checkDraft,
  connectingRoutes,
  draftFromParams,
  draftFromTrip,
  draftToParams,
  draftToTrip,
  addLeg,
  removeLeg,
  canAddLeg,
  transferFrom,
  EMPTY_DRAFT,
  foldBetweenTimepoints,
  formatDays,
  pruneStops,
  shortStopName,
  type StopItem,
  type TripDraft,
} from './index';

let ds: Dataset;
let f5: RouteFile;
let f15: RouteFile;
let routes: Map<string, RouteInfo>;
let stops: Map<string, StopInfo>;
beforeAll(async () => {
  ({ ds } = await sampleData());
  f5 = ds.routeFiles.get('5-NAN')!;
  f15 = ds.routeFiles.get('15-NAN')!;
  routes = new Map(ds.routes.map((r) => [r.id, r]));
  stops = new Map(ds.stops.map((s) => [s.id, s]));
});

// Routes 5 and 15 share Jingle Pot Rd: both go from Sarum Rise Way to Black Diamond Dr.
const SARUM = '109750';
const BLACK_DIAMOND = '104172';

const draft = (over: Partial<TripDraft>): TripDraft => ({ ...EMPTY_DRAFT, routeIds: ['5-NAN', '15-NAN'], ...over });

describe('the draft lives in the URL', () => {
  it('round-trips every field, and keeps URLs short for defaults', () => {
    const d = draft({ board: SARUM, alight: BLACK_DIAMOND, when: 'fixed', time: '08:15', days: [1, 3, 5], name: 'Work' });
    const p = draftToParams(d, 'preview');
    expect(draftFromParams(p)).toEqual({ draft: d, step: 'preview' });
    expect(draftToParams(EMPTY_DRAFT, 'routes').toString()).toBe('');
  });

  it('ignores junk', () => {
    const { draft: d, step } = draftFromParams(new URLSearchParams('step=hack&time=25:99&days=79x1&when=later'));
    expect(step).toBe('routes');
    expect(d.time).toBe('08:00');
    expect(d.days).toEqual([1]);
    expect(d.when).toBe('now');
  });

  it('opens a saved trip for editing', () => {
    const t: SavedTrip = {
      id: 'x',
      name: 'Work',
      legs: [{ routeIds: ['5-NAN'], board: { kind: 'stop', stopId: SARUM }, alight: { kind: 'stop', stopId: BLACK_DIAMOND } }],
      departure: { kind: 'fixed', time: '07:40', days: [1, 2] },
      defaultView: 'map',
      sortOrder: 1,
      createdAt: 0,
      updatedAt: 0,
    };
    expect(draftFromTrip(t)).toEqual({
      prev: [],
      routeIds: ['5-NAN'],
      dirs: {},
      board: SARUM,
      alight: BLACK_DIAMOND,
      when: 'fixed',
      time: '07:40',
      days: [1, 2],
      name: 'Work',
    });
  });
});

describe('5 or 15: which routes make the trip', () => {
  it('both routes connect along the shared stretch', () => {
    expect(connectingRoutes([f5, f15], SARUM, BLACK_DIAMOND)).toEqual(['5-NAN', '15-NAN']);
  });

  it('nothing connects backwards (alight before board)', () => {
    expect(connectingRoutes([f5, f15], BLACK_DIAMOND, SARUM)).toEqual([]);
    const c = checkDraft(draft({ board: BLACK_DIAMOND, alight: SARUM }), [f5, f15]);
    expect(c.canSave).toBe(false);
    expect(c.stops[0]).toMatch(/None of these routes/);
  });

  it('a stop only one route reaches: saves with that route, and says which was dropped', () => {
    const only = alightItems([f5, f15], SARUM).find((i) => i.routeIds.length === 1)!;
    expect(only).toBeDefined();
    const d = draft({ board: SARUM, alight: only.stopId });
    const c = checkDraft(d, [f5, f15]);
    expect(c.canSave).toBe(true);
    expect(c.connecting).toEqual(only.routeIds);
    expect(c.dropped).toHaveLength(1);
    const trip = draftToTrip(d, c, 'auto');
    expect(trip.legs[0].routeIds).toEqual(only.routeIds);
  });

  it('every step reports what’s missing, and an incomplete draft can’t be saved', () => {
    const c = checkDraft({ ...EMPTY_DRAFT }, []);
    expect(c.routes).toHaveLength(1);
    expect(c.stops[0]).toMatch(/get on/);
    expect(c.canSave).toBe(false);
    expect(() => draftToTrip(EMPTY_DRAFT, c, 'x')).toThrow();
    expect(checkDraft(draft({ board: SARUM }), [f5, f15]).stops[0]).toMatch(/get off/);
    expect(checkDraft(draft({ board: SARUM, alight: SARUM }), [f5, f15]).stops[0]).toMatch(/different/);
    const noDays = checkDraft(draft({ board: SARUM, alight: BLACK_DIAMOND, when: 'fixed', days: [] }), [f5, f15]);
    expect(noDays.when[0]).toMatch(/day/);
    expect(noDays.canSave).toBe(false);
  });

  it('saves a complete 5-or-15 trip with only stable ids', () => {
    const d = draft({ board: SARUM, alight: BLACK_DIAMOND, when: 'fixed', time: '08:15', days: [5, 1, 3] });
    const t = draftToTrip(d, checkDraft(d, [f5, f15]), 'auto name');
    expect(t).toEqual({
      name: 'auto name',
      legs: [
        {
          routeIds: ['5-NAN', '15-NAN'],
          board: { kind: 'stop', stopId: SARUM },
          alight: { kind: 'stop', stopId: BLACK_DIAMOND },
        },
      ],
      departure: { kind: 'fixed', time: '08:15', days: [1, 3, 5] },
    });
    expect(JSON.stringify(t)).not.toMatch(/:\d{7,}/); // no trip/shape/service ids
  });
});

describe('changing routes keeps stops only while they still work', () => {
  it('drops the stops when no selected route serves them any more', () => {
    const d = draft({ board: SARUM, alight: BLACK_DIAMOND });
    expect(pruneStops(d, [f5, f15])).toBe(d);
    const only1 = pruneStops({ ...d, routeIds: ['1-NAN'] }, [ds.routeFiles.get('1-NAN')!]);
    expect(only1.board).toBeUndefined();
    expect(only1.alight).toBeUndefined();
  });

  it('keeps the get-on stop but clears an alight the remaining route can’t reach', () => {
    const only = alightItems([f5, f15], SARUM).find((i) => i.routeIds.length === 1)!;
    const other = ['5-NAN', '15-NAN'].find((r) => r !== only.routeIds[0])!;
    const d = pruneStops(draft({ routeIds: [other], board: SARUM, alight: only.stopId }), [f5, f15]);
    expect(d.board).toBe(SARUM);
    expect(d.alight).toBeUndefined();
  });
});

describe('stop lists', () => {
  it('get-on sections per route and direction, badged with every selected route at each stop', () => {
    const sections = boardSections([f5, f15]);
    expect(sections.map((s) => s.routeId)).toContain('5-NAN');
    expect(sections.map((s) => s.routeId)).toContain('15-NAN');
    const sarum = sections.flatMap((s) => s.items).find((i) => i.stopId === SARUM)!;
    expect(sarum.routeIds.sort()).toEqual(['15-NAN', '5-NAN']);
    // No stop appears twice in one section.
    for (const s of sections) expect(new Set(s.items.map((i) => i.stopId)).size).toBe(s.items.length);
  });

  it('get-off list is downstream only, nearest first', () => {
    const items = alightItems([f5, f15], SARUM);
    expect(items.map((i) => i.stopId)).toContain(BLACK_DIAMOND);
    expect(items.map((i) => i.stopId)).not.toContain(SARUM);
    const rides = items.map((i) => i.rideSec!);
    expect([...rides].sort((a, b) => a - b)).toEqual(rides);
  });

  it('folds untimed stops between timed ones', () => {
    const it = (stopId: string, timepoint: boolean): StopItem => ({ stopId, timepoint, routeIds: [] });
    const rows = foldBetweenTimepoints([it('a', true), it('b', false), it('c', false), it('d', true), it('e', false)]);
    expect(rows.map((r) => (r.kind === 'stop' ? r.item.stopId : r.items.map((x) => x.stopId).join('')))).toEqual([
      'a',
      'bc',
      'd',
      'e', // a single untimed stop isn't worth a "1 more stop" row
    ]);
  });
});

describe('names and labels', () => {
  it('auto-names like "5/15 · Country Club → VIU"', () => {
    expect(shortStopName('Bay A at Country Club Exch')).toBe('Country Club');
    expect(shortStopName('Bay A at VIU Exch')).toBe('VIU');
    expect(shortStopName('Jingle Pot Rd at Sarum Rise Way')).toBe('Sarum Rise Way');
    expect(shortStopName('6900 Blk Island Hwy N')).toBe('6900 Blk Island Hwy N');
    expect(autoTripName(['5-NAN', '15-NAN'], routes, stops.get(SARUM), stops.get(BLACK_DIAMOND))).toBe(
      '5/15 · Sarum Rise Way → Black Diamond Dr',
    );
    const name = autoTripName(['5-NAN', '15-NAN'], routes, stops.get('110516'), stops.get('110071'));
    expect(name).toBe('5/15 · Country Club → VIU');
    expect(autoTripName(['5-NAN'], routes)).toBe('5');
  });

  it('describes days simply', () => {
    expect(formatDays([1, 2, 3, 4, 5])).toBe('Mon–Fri');
    expect(formatDays([0, 6])).toBe('Weekends');
    expect(formatDays([0, 1, 2, 3, 4, 5, 6])).toBe('Every day');
    expect(formatDays([0, 3, 1])).toBe('Mon, Wed, Sun');
  });
});

describe('multi-step trips (Phase 12)', () => {
  it('adds a bus after this one, keeping only the routes that connect', () => {
    const d = draft({ board: SARUM, alight: BLACK_DIAMOND, routeIds: ['5-NAN', '15-NAN', '40-NAN'] });
    const check = checkDraft(d, [f5, f15, ds.routeFiles.get('40-NAN')!]);
    const two = addLeg(d, check);
    expect(two.prev).toEqual([{ routeIds: ['5-NAN', '15-NAN'], board: SARUM, alight: BLACK_DIAMOND }]);
    expect(two).toMatchObject({ routeIds: [], board: undefined, alight: undefined });
    expect(transferFrom(two)).toBe(BLACK_DIAMOND);
    expect(removeLeg(two)).toMatchObject({ prev: [], routeIds: ['5-NAN', '15-NAN'], board: SARUM, alight: BLACK_DIAMOND });
  });

  it('allows up to 3 buses', () => {
    const leg = { routeIds: ['5-NAN'], board: SARUM, alight: BLACK_DIAMOND };
    expect(canAddLeg(draft({ prev: [leg] }))).toBe(true);
    expect(canAddLeg(draft({ prev: [leg, leg] }))).toBe(false);
  });

  it('keeps earlier buses in the URL and in the saved trip', () => {
    const d = draft({
      prev: [{ routeIds: ['15-NAN'], board: SARUM, alight: BLACK_DIAMOND }],
      routeIds: ['5-NAN'],
      board: BLACK_DIAMOND,
      alight: '104176',
    });
    expect(draftFromParams(draftToParams(d, 'stops'))).toEqual({ draft: d, step: 'stops' });
    expect(draftFromParams(new URLSearchParams('leg1=junk&leg2=:a:b')).draft.prev).toEqual([]);
    const trip = draftToTrip(d, { ...checkDraft(d, [f5]), canSave: true, connecting: ['5-NAN'] }, 'x');
    expect(trip.legs.map((l) => l.routeIds)).toEqual([['15-NAN'], ['5-NAN']]);
    expect(draftFromTrip({ ...trip, id: 'x', defaultView: 'map', sortOrder: 1, createdAt: 0, updatedAt: 0 }).prev).toEqual(d.prev);
  });

  it('only lets the next bus start within 1 km of where you got off', () => {
    const far = [...stops.values()].find((s) => Math.abs(s.lat - stops.get(BLACK_DIAMOND)!.lat) > 0.05)!;
    const d = draft({ prev: [{ routeIds: ['15-NAN'], board: SARUM, alight: BLACK_DIAMOND }], board: far.id, alight: SARUM });
    expect(checkDraft(d, [f5, f15], stops).stops[0]).toBe('Pick a stop within 1 km of where you got off.');
    const near = draft({ prev: [{ routeIds: ['15-NAN'], board: SARUM, alight: BLACK_DIAMOND }], board: BLACK_DIAMOND });
    expect(checkDraft(near, [f5, f15], stops).stops).not.toContain('Pick a stop within 1 km of where you got off.');
  });

  it('names multi-step trips by each bus', () => {
    expect(autoTripName(['40-NAN'], routes, stops.get(SARUM), stops.get(BLACK_DIAMOND), [['15-NAN']])).toBe(
      '15 › 40 · Sarum Rise Way → Black Diamond Dr',
    );
  });
});
