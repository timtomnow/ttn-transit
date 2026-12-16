import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeAlerts, decodeTripUpdates, decodeVehicles, startTimeToSec } from '../src/decode';

const pb = (name: string) => new Uint8Array(fs.readFileSync(`sample-files/GTFS/${name}.pb`));

describe('vehicle positions', () => {
  const { feedTs, vehicles } = decodeVehicles(pb('vehicleupdates'));

  it('decodes every vehicle with a position', () => {
    expect(vehicles.length).toBe(41);
    expect(feedTs).toBeGreaterThan(Date.parse('2026-12-16T00:00:00Z'));
    for (const v of vehicles) {
      expect(v.lat).toBeGreaterThan(48.5);
      expect(v.lat).toBeLessThan(50);
      expect(v.lon).toBeGreaterThan(-125.5);
      expect(v.lon).toBeLessThan(-123);
    }
  });

  it('maps trip, stop and status fields', () => {
    const v = vehicles.find((x) => x.tripId === '4034209:14949862:15484741')!;
    expect(v).toMatchObject({
      id: '3131331039',
      routeId: '40-NAN',
      directionId: 0,
      startDate: '20261216',
      startSec: 8 * 3600 + 40 * 60,
      stopId: '110483',
      stopSeq: 42,
      status: 'IN_TRANSIT_TO',
      occupancy: 'MANY_SEATS_AVAILABLE',
    });
    expect(v.label).toBeUndefined(); // same as id, so dropped
    expect(v.ts).toBe(1797438025 * 1000);
  });
});

describe('trip updates', () => {
  const { tripUpdates } = decodeTripUpdates(pb('tripupdates'));

  it('decodes per-stop predictions in unix ms', () => {
    const tu = tripUpdates.find((t) => t.tripId === '4028318:14947558:14954572')!;
    expect(tu).toMatchObject({ routeId: '20-NAN', directionId: 1, startSec: 9 * 3600, canceled: false });
    const first = tu.stops[0];
    expect(first).toMatchObject({ stopId: '109903', seq: 29, arr: 1797438029000, dep: 1797438030000, delay: -90 });
  });

  it('flags canceled trips', () => {
    expect(tripUpdates.some((t) => t.canceled)).toBe(true);
    const canceled = tripUpdates.find((t) => t.tripId === '4028376:14946683:15484716');
    if (canceled) expect(canceled.canceled).toBe(true);
  });

  it('keeps the JSON compact', () => {
    const size = JSON.stringify(tripUpdates).length;
    expect(size).toBeLessThan(400_000); // vs 158 KB protobuf; gzip shrinks it a lot
    expect(JSON.stringify(tripUpdates)).not.toContain('null');
  });
});

describe('alerts', () => {
  const { alerts } = decodeAlerts(pb('alerts'));

  it('decodes the route 30 stop closure', () => {
    const a = alerts.find((x) => x.id === 'ft-TX1230837')!;
    expect(a.header).toBe('STOP CLOSURE');
    expect(a.description).toMatch(/Hospital Commons/);
    expect(a.entities).toEqual([{ routeId: '30-NAN', stopId: '109983' }]);
    expect(a.periods[0].start).toBe(1757592000 * 1000);
    expect(a.severity).toBe('WARNING');
  });

  it('decodes the route 70 detour and multi-route stop closure', () => {
    expect(alerts.some((a) => a.header === 'DETOUR' && a.entities.some((e) => e.routeId === '70-NAN'))).toBe(true);
    const closed = alerts.find((a) => a.description.includes('110300'))!;
    const routes = new Set(closed.entities.map((e) => e.routeId));
    for (const r of ['9-NAN', '20A-NAN', '31-NAN', '40-NAN']) expect(routes.has(r)).toBe(true);
  });

  it('decodes trip-level cancellation alerts', () => {
    const c = alerts.find((a) => a.header === 'Canceled' && a.entities.some((e) => e.tripId))!;
    expect(c.entities[0].tripId).toBe('4028376:14946683:15484716');
  });
});

it('parses GTFS start times past midnight', () => {
  expect(startTimeToSec('25:10:00')).toBe(25 * 3600 + 600);
  expect(startTimeToSec('')).toBeUndefined();
});
