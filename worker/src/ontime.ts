// On-time collector (Phase 13): a Worker cron, once a minute. Runtime-agnostic
// (tested in Node). It reads BC Transit's vehicle positions, turns each bus
// into a sighting (trip, stop it's at or heading to, time), and sends them all
// to Supabase's ontime_collect, which keeps only the watched routes. Every
// CANCEL_EVERY_MIN minutes it also reads the (much bigger) trip-updates feed
// and the alerts, after the sightings are safely sent, so a run that hits the
// free plan's CPU limit still saves the positions. From those it reports:
// - cancelled trips (canceled trip updates, and trips named by an active
//   per-trip "Canceled" alert);
// - "no bus assigned": trips that have started and aren't over, with no bus
//   in the vehicle feed. The nightly scorer counts a trip as unassigned only
//   if no bus was ever seen on it that day and it wasn't cancelled.
//
// About buses only: nothing about app users passes through here.

import type { RtAlert, RtTripUpdate, RtVehicle } from '../../src/data/realtimeTypes';
import { gtfsTimeToMs } from '../../src/lib/time';
import { decodeAlerts, decodeTripUpdates, decodeVehicles } from './decode';
import type { FeedSource } from './handler';

export const CANCEL_EVERY_MIN = 5;
const MAX_BATCH = 300;

/** A sighting on the wire (short keys; see supabase/migrations/0003_ontime.sql). */
export type OntimeObs = { d: string; r: string; dir: 0 | 1; s: number; q: number; st: string; t: number; x: boolean };
export type OntimeCanceled = { d: string; r: string; dir: 0 | 1; s: number };
/** A trip seen running with no bus at time `t` (ms). */
export type OntimeUnassigned = { d: string; r: string; dir: 0 | 1; s: number; t: number };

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

type DescribedTrip = RtTripUpdate & { routeId: string; startDate: string; startSec: number; directionId: 0 | 1 };
const described = (u: RtTripUpdate): u is DescribedTrip =>
  !!u.routeId && !!u.startDate && YMD.test(u.startDate) && u.startSec !== undefined && u.directionId !== undefined;
const ref = (u: DescribedTrip) => ({ d: day(u.startDate), r: u.routeId, dir: u.directionId, s: u.startSec });

/** Trip ids named by a per-trip "Canceled" alert active at `now` (mirrors src/lib/realtime/alerts.ts). */
export function alertCanceledTripIds(alerts: readonly RtAlert[], now: number): Set<string> {
  const out = new Set<string>();
  for (const a of alerts) {
    if (!a.entities.length || !a.entities.every((e) => !!e.tripId) || !/cancel/i.test(a.header)) continue;
    const active = !a.periods.length || a.periods.some((p) => (p.start === undefined || p.start <= now) && (p.end === undefined || now < p.end));
    if (active) for (const e of a.entities) out.add(e.tripId!);
  }
  return out;
}

/** Trips the feed reports as cancelled (trip updates, plus trips named by `alertTripIds`). */
export function canceledTrips(updates: readonly RtTripUpdate[], alertTripIds: ReadonlySet<string> = new Set()): OntimeCanceled[] {
  return updates.filter(described).filter((u) => u.canceled || (!!u.tripId && alertTripIds.has(u.tripId))).map(ref);
}

/**
 * Trips that have started, aren't over (a stop still ahead) and have no bus
 * in the vehicle feed, by trip id or by route + day + start time. Cancelled
 * ones are left out.
 */
export function unassignedTrips(
  updates: readonly RtTripUpdate[],
  vehicles: readonly RtVehicle[],
  now: number,
  alertTripIds: ReadonlySet<string> = new Set(),
): OntimeUnassigned[] {
  const byId = new Set(vehicles.map((v) => v.tripId).filter(Boolean));
  const byStart = new Set(vehicles.map((v) => `${v.routeId}|${v.startDate}|${v.startSec}`));
  const out: OntimeUnassigned[] = [];
  for (const u of updates) {
    if (!described(u) || u.canceled || (u.tripId && alertTripIds.has(u.tripId))) continue;
    if ((u.tripId && byId.has(u.tripId)) || byStart.has(`${u.routeId}|${u.startDate}|${u.startSec}`)) continue;
    if (gtfsTimeToMs(u.startDate, u.startSec) > now) continue;
    if (!u.stops.some((s) => (s.dep ?? s.arr ?? 0) >= now)) continue;
    out.push({ ...ref(u), t: now });
  }
  return out;
}

export type OntimeSink = (obs: OntimeObs[], canceled: OntimeCanceled[], unassigned?: OntimeUnassigned[]) => Promise<void>;

/** Calls supabase rpc/ontime_collect with the public key + the on-time token. */
export function supabaseOntimeSink(url: string, key: string, token: string, fetchFn: typeof fetch = fetch): OntimeSink {
  const endpoint = `${url.replace(/\/$/, '')}/rest/v1/rpc/ontime_collect`;
  const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (!key.startsWith('sb_')) headers.Authorization = `Bearer ${key}`;
  return async (obs, canceled, unassigned = []) => {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      // p_unassigned only when there is some, so this Worker still works
      // against a database that hasn't run 0004 yet.
      body: JSON.stringify({ p_token: token, p_obs: obs, p_canceled: canceled, ...(unassigned.length ? { p_unassigned: unassigned } : {}) }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`ontime_collect HTTP ${res.status}`);
  };
}

/**
 * One collector run. `minute` (0–59) decides whether cancellations and
 * unassigned trips are checked too. `now` is the run's time (unix ms).
 */
export async function collectOnce(
  source: FeedSource,
  sink: OntimeSink,
  minute: number,
  now = Date.now(),
): Promise<{ obs: number; canceled: number; unassigned: number }> {
  const { vehicles } = decodeVehicles(await source.fetch('vehicles'));
  const obs = vehicleObs(vehicles);
  for (let i = 0; i < obs.length; i += MAX_BATCH) await sink(obs.slice(i, i + MAX_BATCH), []);
  let canceled = 0;
  let unassigned = 0;
  if (minute % CANCEL_EVERY_MIN === 0) {
    const { tripUpdates } = decodeTripUpdates(await source.fetch('tripUpdates'));
    // Alerts are optional: without them, alert-only cancellations are missed.
    const alertIds = await source
      .fetch('alerts')
      .then((b) => alertCanceledTripIds(decodeAlerts(b).alerts, now))
      .catch(() => new Set<string>());
    const c = canceledTrips(tripUpdates, alertIds);
    const u = unassignedTrips(tripUpdates, vehicles, now, alertIds);
    canceled = c.length;
    unassigned = u.length;
    for (let i = 0; i < c.length; i += MAX_BATCH) await sink([], c.slice(i, i + MAX_BATCH));
    for (let i = 0; i < u.length; i += MAX_BATCH) await sink([], [], u.slice(i, i + MAX_BATCH));
  }
  return { obs: obs.length, canceled, unassigned };
}
