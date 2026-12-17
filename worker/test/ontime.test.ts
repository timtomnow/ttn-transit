import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RtFeedName } from '../../src/data/realtimeTypes';
import type { FeedSource } from '../src/handler';
import { canceledTrips, collectOnce, supabaseOntimeSink, vehicleObs, type OntimeCanceled, type OntimeObs } from '../src/ontime';
import { decodeTripUpdates, decodeVehicles } from '../src/decode';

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

  it('sends sightings every minute, and cancellations every 5 minutes after them', async () => {
    const calls: { obs: OntimeObs[]; canceled: OntimeCanceled[] }[] = [];
    const sink = async (obs: OntimeObs[], canceled: OntimeCanceled[]) => void calls.push({ obs, canceled });
    const src = fixtures();
    expect(await collectOnce(src, sink, 7)).toMatchObject({ obs: 36, canceled: 0 });
    expect(src.fetched).toEqual(['vehicles']);
    calls.length = 0;
    const src2 = fixtures();
    const r = await collectOnce(src2, sink, 10);
    expect(r.canceled).toBeGreaterThan(0);
    expect(src2.fetched).toEqual(['vehicles', 'tripUpdates']);
    expect(calls[0].obs.length).toBe(36); // positions first
    expect(calls[calls.length - 1].canceled.length).toBe(r.canceled);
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
    const fail = (async () => new Response(null, { status: 401 })) as unknown as typeof fetch;
    await expect(supabaseOntimeSink('https://p.supabase.co', 'k', 'tok', fail)([], [])).rejects.toThrow();
  });
});
