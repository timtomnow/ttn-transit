// On-time collector (Phase 13): a Worker cron, once a minute. Runtime-agnostic
// (tested in Node). It reads BC Transit's vehicle positions, turns each bus
// into a sighting (trip, stop it's at or heading to, time), and sends them all
// to Supabase's ontime_collect, which keeps only the watched routes. Every
// CANCEL_EVERY_MIN minutes it also reports cancelled trips from the (much
// bigger) trip-updates feed, after the sightings are safely sent, so a run
// that hits the free plan's CPU limit still saves the positions.
//
// About buses only: nothing about app users passes through here.

import type { RtTripUpdate, RtVehicle } from '../../src/data/realtimeTypes';
import { decodeTripUpdates, decodeVehicles } from './decode';
import type { FeedSource } from './handler';

export const CANCEL_EVERY_MIN = 5;
const MAX_BATCH = 300;

/** A sighting on the wire (short keys; see supabase/migrations/0003_ontime.sql). */
export type OntimeObs = { d: string; r: string; dir: 0 | 1; s: number; q: number; st: string; t: number; x: boolean };
export type OntimeCanceled = { d: string; r: string; dir: 0 | 1; s: number };

const day = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
const YMD = /^\d{8}$/;

/** Buses tied to a trip and a stop, as sightings. Others (no trip, no stop) are skipped. */
export function vehicleObs(vehicles: readonly RtVehicle[]): OntimeObs[] {
  const out: OntimeObs[] = [];
  for (const v of vehicles) {
    if (!v.routeId || !v.startDate || !YMD.test(v.startDate) || v.startSec === undefined) continue;
    if (v.directionId === undefined || v.stopSeq === undefined || !v.stopId || !v.ts) continue;
    out.push({
      d: day(v.startDate),
      r: v.routeId,
      dir: v.directionId,
      s: v.startSec,
      q: v.stopSeq,
      st: v.stopId,
      t: v.ts,
      x: v.status === 'STOPPED_AT',
    });
  }
  return out;
}

/** Trips the feed reports as cancelled. */
export function canceledTrips(updates: readonly RtTripUpdate[]): OntimeCanceled[] {
  return updates
    .filter((u) => u.canceled && u.routeId && u.startDate && YMD.test(u.startDate) && u.startSec !== undefined && u.directionId !== undefined)
    .map((u) => ({ d: day(u.startDate!), r: u.routeId!, dir: u.directionId!, s: u.startSec! }));
}

export type OntimeSink = (obs: OntimeObs[], canceled: OntimeCanceled[]) => Promise<void>;

/** Calls supabase rpc/ontime_collect with the public key + the on-time token. */
export function supabaseOntimeSink(url: string, key: string, token: string, fetchFn: typeof fetch = fetch): OntimeSink {
  const endpoint = `${url.replace(/\/$/, '')}/rest/v1/rpc/ontime_collect`;
  const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (!key.startsWith('sb_')) headers.Authorization = `Bearer ${key}`;
  return async (obs, canceled) => {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ p_token: token, p_obs: obs, p_canceled: canceled }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`ontime_collect HTTP ${res.status}`);
  };
}

/** One collector run. `minute` (0–59) decides whether cancellations are checked too. */
export async function collectOnce(source: FeedSource, sink: OntimeSink, minute: number): Promise<{ obs: number; canceled: number }> {
  const obs = vehicleObs(decodeVehicles(await source.fetch('vehicles')).vehicles);
  for (let i = 0; i < obs.length; i += MAX_BATCH) await sink(obs.slice(i, i + MAX_BATCH), []);
  let canceled = 0;
  if (minute % CANCEL_EVERY_MIN === 0) {
    const c = canceledTrips(decodeTripUpdates(await source.fetch('tripUpdates')).tripUpdates);
    canceled = c.length;
    for (let i = 0; i < c.length; i += MAX_BATCH) await sink([], c.slice(i, i + MAX_BATCH));
  }
  return { obs: obs.length, canceled };
}
