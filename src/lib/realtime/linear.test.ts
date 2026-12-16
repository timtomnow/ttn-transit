import { beforeAll, describe, expect, it } from 'vitest';
import type { RtAllResponse } from '@/data/realtimeTypes';
import type { TripLeg } from '@/types';
import { sampleData } from '@/test/sampleData';
import { SNAPSHOT_NOW, sampleRealtime } from '@/test/sampleRealtime';
import { alightOptions, type ScheduleContext } from '@/lib/schedule';
import {
  approachingVehicles,
  indexRealtime,
  LINEAR_BEFORE,
  LINEAR_MAX_BEFORE,
  linearBeforeFor,
  linearBuses,
  linearLine,
  slotOf,
  tripBoard,
  type LinearLine,
} from './index';

let ctx: ScheduleContext;
let rt: RtAllResponse;
beforeAll(async () => {
  ({ ctx } = await sampleData());
  rt = sampleRealtime();
});

const ASHLEE = '109762'; // route 5; its 9:37 bus is tracked at the snapshot
const VIU = '110520';
const SARUM = '109750'; // shared by routes 5 and 15
const BLACK_DIAMOND = '104172';
const leg = (routeIds: string[], board: string, alight: string): TripLeg => ({
  routeIds,
  board: { kind: 'stop', stopId: board },
  alight: { kind: 'stop', stopId: alight },
});

describe('the line', () => {
  it('runs from a few stops before my stop to where I get off', () => {
    const line = linearLine(ctx, leg(['5-NAN'], ASHLEE, VIU))!;
    expect(line.routeId).toBe('5-NAN');
    expect(line.stops[line.boardSlot]).toMatchObject({ stopId: ASHLEE, role: 'board', x: 0 });
    expect(line.stops.at(-1)).toMatchObject({ stopId: VIU, role: 'alight' });
    expect(line.boardSlot).toBeLessThanOrEqual(LINEAR_BEFORE);
    expect(line.stops.slice(0, line.boardSlot).every((s) => s.role === 'before' && s.x < 0)).toBe(true);
    expect(line.stops.slice(line.boardSlot + 1, -1).every((s) => s.role === 'ride')).toBe(true);
    // Distances increase along the line.
    const xs = line.stops.map((s) => s.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    expect(line.stops.some((s) => s.timepoint)).toBe(true);
  });

  it('is null when no route makes the trip', () => {
    expect(linearLine(ctx, leg(['5-NAN'], VIU, ASHLEE.replace(/./, '9')))).toBeNull();
  });

  it('places distances between stops proportionally, and flags "further back"', () => {
    const line: LinearLine = {
      routeId: 'r',
      patternId: 'p',
      boardSlot: 2,
      stops: [
        { stopId: 'a', x: -400, timepoint: true, role: 'before' },
        { stopId: 'b', x: -100, timepoint: false, role: 'before' },
        { stopId: 'c', x: 0, timepoint: true, role: 'board' },
        { stopId: 'd', x: 500, timepoint: true, role: 'alight' },
      ],
    };
    expect(slotOf(line, -400)).toBe(0);
    expect(slotOf(line, -250)).toBeCloseTo(0.5, 9);
    expect(slotOf(line, -50)).toBeCloseTo(1.5, 9);
    expect(slotOf(line, 0)).toBe(2);
    expect(slotOf(line, 250)).toBeCloseTo(2.5, 9);
    expect(slotOf(line, -900)).toBe(-1);
    expect(slotOf(line, 9999)).toBe(3);
  });
});

describe('buses on the line', () => {
  it('shows exactly the buses the map shows (approachingVehicles), before my stop', () => {
    const l = leg(['5-NAN'], ASHLEE, VIU);
    const board = tripBoard(ctx, indexRealtime(rt), { legs: [l], departure: { kind: 'now' } }, SNAPSHOT_NOW);
    const line = linearLine(ctx, l)!;
    const buses = linearBuses(ctx, line, board);
    expect(buses.map((b) => b.vehicleId).sort()).toEqual(approachingVehicles(board).map((v) => v.id).sort());
    expect(buses.length).toBeGreaterThan(0);
    for (const b of buses) {
      expect(b.slot).toBeLessThanOrEqual(line.boardSlot);
      expect(b.toGoM).toBeGreaterThan(0);
      expect(b.option.board.prediction.kind).toBe('live');
    }
  });

  it('either/or: buses on both routes are placed by their own distance to my stop', () => {
    const l = leg(['5-NAN', '15-NAN'], SARUM, BLACK_DIAMOND);
    expect(alightOptions([ctx.routes.get('5-NAN')!, ctx.routes.get('15-NAN')!], SARUM).some((o) => o.stopId === BLACK_DIAMOND)).toBe(true);
    const line = linearLine(ctx, l)!;
    expect(line.stops[line.boardSlot].stopId).toBe(SARUM);
    const board = tripBoard(ctx, indexRealtime(rt), { legs: [l], departure: { kind: 'now' } }, SNAPSHOT_NOW);
    const buses = linearBuses(ctx, line, board);
    expect(buses.map((b) => b.vehicleId).sort()).toEqual(approachingVehicles(board).map((v) => v.id).sort());
    // Nearest first, and a further bus never sits nearer my stop on the line.
    for (let i = 1; i < buses.length; i++) {
      expect(buses[i].toGoM).toBeGreaterThanOrEqual(buses[i - 1].toGoM);
      expect(buses[i].slot).toBeLessThanOrEqual(buses[i - 1].slot);
    }
  });

  it('no live data → no buses (and no crash)', () => {
    const l = leg(['5-NAN'], ASHLEE, VIU);
    const board = tripBoard(ctx, undefined, { legs: [l], departure: { kind: 'now' } }, SNAPSHOT_NOW);
    expect(linearBuses(ctx, linearLine(ctx, l)!, board)).toEqual([]);
  });
});

describe('how far back the line reaches', () => {
  it('stretches to include the nearest approaching bus, within limits', () => {
    const l = leg(['5-NAN'], ASHLEE, VIU);
    const board = tripBoard(ctx, indexRealtime(rt), { legs: [l], departure: { kind: 'now' } }, SNAPSHOT_NOW);
    // At the default 8 stops, the tracked bus is further back than the line.
    const short = linearLine(ctx, l)!;
    expect(linearBuses(ctx, short, board)[0].slot).toBe(-1);
    const n = linearBeforeFor(ctx, l, board);
    expect(n).toBeGreaterThan(LINEAR_BEFORE);
    expect(n).toBeLessThanOrEqual(LINEAR_MAX_BEFORE);
    const long = linearLine(ctx, l, n)!;
    const bus = linearBuses(ctx, long, board)[0];
    expect(bus.slot).toBeGreaterThanOrEqual(0); // now on the line
    expect(bus.slot).toBeLessThan(long.boardSlot);
  });

  it('stays at the default with no buses', () => {
    const l = leg(['5-NAN'], ASHLEE, VIU);
    const board = tripBoard(ctx, undefined, { legs: [l], departure: { kind: 'now' } }, SNAPSHOT_NOW);
    expect(linearBeforeFor(ctx, l, board)).toBe(LINEAR_BEFORE);
  });
});
