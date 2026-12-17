import { beforeAll, describe, expect, it } from 'vitest';
import type { RouteFile, StopInfo } from '@/data/types';
import { sampleData } from '@/test/sampleData';
import {
  alightItems,
  alightSections,
  applyDirections,
  boardableDirections,
  draftFromParams,
  draftToParams,
  EMPTY_DRAFT,
  isDirectionSelected,
  nearbyStops,
  nearSections,
  pruneStops,
  routeDirections,
  toggleDirection,
  type TripDraft,
} from './index';

let f5: RouteFile;
let f40: RouteFile;
let stops: StopInfo[];
const VIU_BAY_B = '110519'; // the 40 stops here both ways
const byName = (name: string) => stops.find((s) => s.name === name)!.id;

beforeAll(async () => {
  const { ds } = await sampleData();
  f5 = ds.routeFiles.get('5-NAN')!;
  f40 = ds.routeFiles.get('40-NAN')!;
  stops = ds.stops;
});

const draft = (over: Partial<TripDraft>): TripDraft => ({ ...EMPTY_DRAFT, ...over });

describe('route directions', () => {
  it('names each direction by its main headsign', () => {
    expect(routeDirections(f40).map((d) => [d.directionId, d.headsign])).toEqual([
      [0, 'VIU Express - to Downtown'],
      [1, 'VIU Express - to Woodgrove'],
    ]);
    expect(routeDirections(f5)).toHaveLength(1); // a loop
  });

  it('offers only the directions you can board near the change', () => {
    const near = (name: string) => new Set(nearbyStops(byName(name), stops).map((w) => w.toStopId));
    expect(boardableDirections(f40, near('Bay D at VIU Exch')).map((d) => d.directionId)).toEqual([0, 1]);
    // Downtown is where "to Downtown" ends: only "to Woodgrove" starts there.
    expect(boardableDirections(f40, new Set([byName('Bay H at Downtown Nanaimo Exch')])).map((d) => d.directionId)).toEqual([1]);
  });

  it('limits a route to one direction', () => {
    const [one] = applyDirections([f40], { '40-NAN': 1 });
    expect(new Set(one.patterns.map((p) => p.directionId))).toEqual(new Set([1]));
    expect(applyDirections([f40, f5], {})).toEqual([f40, f5]);
  });
});

describe('direction choice in the draft', () => {
  it('round-trips through the URL', () => {
    const d = draft({ routeIds: ['5-NAN', '40-NAN'], dirs: { '40-NAN': 0 } });
    const p = draftToParams(d, 'routes');
    expect(p.get('routes')).toBe('5-NAN,40-NAN@0');
    expect(draftFromParams(p).draft).toEqual(d);
    // Both directions listed = either way; junk directions are ignored.
    expect(draftFromParams(new URLSearchParams('routes=40-NAN@0,40-NAN@1,5-NAN@x')).draft).toMatchObject({
      routeIds: ['40-NAN', '5-NAN'],
      dirs: {},
    });
  });

  it('ticks and unticks direction rows', () => {
    const both = [0, 1] as const;
    let d = toggleDirection(EMPTY_DRAFT, '40-NAN', 0, both);
    expect(d).toMatchObject({ routeIds: ['40-NAN'], dirs: { '40-NAN': 0 } });
    expect([isDirectionSelected(d, '40-NAN', 0), isDirectionSelected(d, '40-NAN', 1)]).toEqual([true, false]);
    d = toggleDirection(d, '40-NAN', 1, both); // now either way
    expect(d).toMatchObject({ routeIds: ['40-NAN'], dirs: {} });
    d = toggleDirection(d, '40-NAN', 0, both); // keep only "to Woodgrove"
    expect(d).toMatchObject({ routeIds: ['40-NAN'], dirs: { '40-NAN': 1 } });
    d = toggleDirection(d, '40-NAN', 1, both);
    expect(d).toMatchObject({ routeIds: [], dirs: {} });
    // A route shown as one row toggles as before.
    expect(toggleDirection(EMPTY_DRAFT, '5-NAN', undefined)).toMatchObject({ routeIds: ['5-NAN'], dirs: {} });
  });

  it('drops stops the chosen direction cannot use', () => {
    // "Bruce Ave at 4th St" on the "to Downtown" side (there's one each way).
    const toDowntown = f40.patterns.find((p) => p.directionId === 0 && p.stopIds.length > 50)!.stopIds;
    const downtownStop = toDowntown.find((id) => stops.find((s) => s.id === id)?.name === 'Bruce Ave at 4th St')!;
    const d = draft({ routeIds: ['40-NAN'], dirs: { '40-NAN': 1 }, board: VIU_BAY_B, alight: downtownStop });
    expect(pruneStops(d, applyDirections([f40], d.dirs))).toMatchObject({ board: VIU_BAY_B, alight: undefined });
    expect(pruneStops(d, applyDirections([f40], {}))).toBe(d);
  });
});

describe('stop lists by direction', () => {
  it('groups the stops near a change by route and direction', () => {
    const nearby = nearbyStops(byName('Bay D at VIU Exch'), stops);
    const sections = nearSections([f40], nearby);
    expect(sections.map((s) => s.key)).toEqual(['40-NAN:0', '40-NAN:1']);
    // The shared bay is under both; the two "Wakesiah Ave at Queen St" stops are not mixed up.
    for (const s of sections) expect(s.items[0].stopId).toBe(VIU_BAY_B);
    const queen = stops.filter((s) => s.name === 'Wakesiah Ave at Queen St').map((s) => s.id);
    const inSection = (k: number) => sections[k].items.map((i) => i.stopId).filter((id) => queen.includes(id));
    expect(inSection(0)).toHaveLength(1);
    expect(inSection(1)).toHaveLength(1);
    expect(inSection(0)[0]).not.toBe(inSection(1)[0]);
    // Nearest first within a section.
    const meters = new Map(nearby.map((w) => [w.toStopId, w.meters]));
    for (const s of sections) {
      const m = s.items.map((i) => meters.get(i.stopId)!);
      expect(m).toEqual([...m].sort((a, b) => a - b));
    }
  });

  it('splits "where do you get off" when the get-on stop is served both ways', () => {
    const sections = alightSections([f40], VIU_BAY_B)!;
    expect(sections.map((s) => s.key)).toEqual(['40-NAN:0', '40-NAN:1']);
    const ids = (k: number) => new Set(sections[k].items.map((i) => i.stopId));
    expect([...ids(0)].some((id) => ids(1).has(id))).toBe(false);
    expect(ids(0).size + ids(1).size).toBe(alightItems([f40], VIU_BAY_B).length);
    // One way only from here: no split needed.
    expect(alightSections([f40], byName('Bay H at Downtown Nanaimo Exch'))).toBeNull();
    expect(alightSections(applyDirections([f40], { '40-NAN': 0 }), VIU_BAY_B)).toBeNull();
  });
});
