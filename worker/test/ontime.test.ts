import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RtFeedName } from '../../src/data/realtimeTypes';
import type { FeedSource } from '../src/handler';
import {
  alertCanceledTripIds,
  canceledTrips,
  collectOnce,
  supabaseOntimeSink,
  unassignedTrips,
  vehicleObs,
  type OntimeCanceled,
  type OntimeObs,
  type OntimeUnassigned,
} from '../src/ontime';
import { decodeAlerts, decodeTripUpdates, decodeVehicles } from '../src/decode';
import { SNAPSHOT_NOW } from '../../src/test/sampleRealtime';

const pb = (name: string) => new Uint8Array(fs.readFileSync(`sample-files/GTFS/${name}.pb`));

const FILES: Record<RtFeedName, string> = { vehicles: 'vehicleupdates', tripUpdates: 'tripupdates', alerts: 'alerts' };
const fixtures = (): FeedSource & { fetched: RtFeedName[] } => {
  const src = {
    fetched: [] as RtFeedName[],
    async fetch(feed: RtFeedName) {
      src.fetched.push(feed);
      return new Uint8Array(fs.readFileSync(`sample-files/GTFS/${FILES[feed]}.pb`));
    },
  };
  return src;
};

describe('on-time collector', () => {
  it('turns tracked buses into sightings (trip, stop, time), skipping buses without a trip', () => {
    const { vehicles } = decodeVehicles(new Uint8Array(fs.readFileSync('sample-files/GTFS/vehicleupdates.pb')));
    const obs = vehicleObs(vehicles);
    expect(obs.length).toBe(36); // 41 buses, 5 without a trip
    const o = obs[0];
    expect(o.d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Object.keys(o).sort()).toEqual(['d', 'dir', 'q', 'r', 's', 'st', 't', 'x']);
    expect(obs.some((x) => x.x)).toBe(true); // some are STOPPED_AT
  });

  it('reports cancelled trips from trip updates', () => {
    const { tripUpdates } = decodeTripUpdates(new Uint8Array(fs.readFileSync('sample-files/GTFS/tripupdates.pb')));
    const c = canceledTrips(tripUpdates);
    expect(c).toContainEqual({ d: '2026-12-16', r: '20-NAN', dir: expect.any(Number), s: 37200 });
  });

  it('adds trips cancelled only by an active per-trip alert', () => {
    const { tripUpdates } = decodeTripUpdates(pb('tripupdates'));
    const ids = alertCanceledTripIds(decodeAlerts(pb('alerts')).alerts, SNAPSHOT_NOW);
    expect(ids.size).toBeGreaterThan(0);
    expect(canceledTrips(tripUpdates, ids).length).toBeGreaterThanOrEqual(canceledTrips(tripUpdates).length);
    expect(alertCanceledTripIds(decodeAlerts(pb('alerts')).alerts, SNAPSHOT_NOW + 365 * 86_400_000).size).toBe(0);
  });

  it('finds started trips with no bus, and not ones with a bus, not started, or over', () => {
    const { tripUpdates } = decodeTripUpdates(pb('tripupdates'));
    const { vehicles } = decodeVehicles(pb('vehicleupdates'));
    // A running trip with its bus (and a stop still ahead).
    const tracked = tripUpdates.find(
      (u) => !u.canceled && vehicles.some((v) => v.tripId === u.tripId) && u.stops.some((s) => (s.dep ?? s.arr ?? 0) >= SNAPSHOT_NOW),
    )!;
    expect(tracked).toBeDefined();
    const ids = (list: OntimeUnassigned[]) => list.map((x) => `${x.r}|${x.s}`);
    const key = `${tracked.routeId}|${tracked.startSec}`;
    // With its bus: not unassigned. Without it: unassigned.
    expect(ids(unassignedTrips(tripUpdates, vehicles, SNAPSHOT_NOW))).not.toContain(key);
    const without = vehicles.filter((v) => v.tripId !== tracked.tripId);
    expect(ids(unassignedTrips(tripUpdates, without, SNAPSHOT_NOW))).toContain(key);
    // Cancelled by alert: left out.
    expect(ids(unassignedTrips(tripUpdates, without, SNAPSHOT_NOW, new Set([tracked.tripId!])))).not.toContain(key);
    // Long over: no stop ahead.
    expect(unassignedTrips(tripUpdates, [], SNAPSHOT_NOW + 6 * 3600_000)).toEqual([]);
    // Nothing has started 6 hours earlier.
    expect(unassignedTrips(tripUpdates, [], SNAPSHOT_NOW - 6 * 3600_000)).toEqual([]);
    for (const u of unassignedTrips(tripUpdates, [], SNAPSHOT_NOW)) expect(u).toMatchObject({ d: '2026-12-16', t: SNAPSHOT_NOW });
  });

  it('sends sightings every minute; cancellations and unassigned trips every 5 minutes, after them', async () => {
    const calls: { obs: OntimeObs[]; canceled: OntimeCanceled[]; unassigned?: OntimeUnassigned[] }[] = [];
    const sink = async (obs: OntimeObs[], canceled: OntimeCanceled[], unassigned?: OntimeUnassigned[]) =>
      void calls.push({ obs, canceled, unassigned });
    const src = fixtures();
    expect(await collectOnce(src, sink, 7, SNAPSHOT_NOW)).toMatchObject({ obs: 36, canceled: 0, unassigned: 0 });
    expect(src.fetched).toEqual(['vehicles']);
    calls.length = 0;
    const src2 = fixtures();
    const r = await collectOnce(src2, sink, 10, SNAPSHOT_NOW);
    expect(r.canceled).toBeGreaterThan(0);
    expect(src2.fetched).toEqual(['vehicles', 'tripUpdates', 'alerts']);
    expect(calls[0].obs.length).toBe(36); // positions first
    expect(calls.reduce((a, c) => a + c.canceled.length, 0)).toBe(r.canceled);
    expect(calls.reduce((a, c) => a + (c.unassigned?.length ?? 0), 0)).toBe(r.unassigned);
  });

  it('posts to ontime_collect with the token in the body', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    await supabaseOntimeSink('https://p.supabase.co', 'sb_publishable_x', 'tok', fake)([], []);
    expect(seen!.url).toBe('https://p.supabase.co/rest/v1/rpc/ontime_collect');
    expect(JSON.parse(seen!.init.body as string)).toEqual({ p_token: 'tok', p_obs: [], p_canceled: [] });
    const u: OntimeUnassigned = { d: '2026-12-16', r: '5-NAN', dir: 1, s: 79500, t: 1 };
    await supabaseOntimeSink('https://p.supabase.co', 'sb_publishable_x', 'tok', fake)([], [], [u]);
    expect(JSON.parse(seen!.init.body as string).p_unassigned).toEqual([u]);
    const fail = (async () => new Response(null, { status: 401 })) as unknown as typeof fetch;
    await expect(supabaseOntimeSink('https://p.supabase.co', 'k', 'tok', fail)([], [])).rejects.toThrow();
  });
});
