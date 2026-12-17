// A saved trip's "board" (plan.md Phase 8): the next bus to my stop, the
// options after it, and the buses on their way. Multi-step trips (Phase 12)
// also get journeys: each first bus chained to the connecting buses you can
// still make (live-aware), with the walk and the wait at each change. Pure.

import type { RtAlert, RtVehicle } from '@/data/realtimeTypes';
import type { SavedTrip, StopChoice } from '@/types';
import { departureAnchor, tripOptions, tripOptionsAround, type DepartureAnchor, type ScheduleContext } from '@/lib/schedule';
import { alertsFor, isTripCancellationAlert } from './alerts';
import type { RealtimeIndex } from './match';
import { isUpcoming, liveTripOption, type LiveTripOption } from './merge';
import { TRANSFER_BUFFER_MIN, type Walk } from '@/lib/trip/transfer';

/** One change between buses. */
export type Transfer = {
  walk: Walk;
  /** When you're ready at the next stop: the first bus's arrival + the walk. */
  readyAt: number;
  /** Minutes you wait there for the connecting bus (at least TRANSFER_BUFFER_MIN). */
  waitMin: number;
};

/** A first bus and the connecting buses you'll make, in order. */
export type Journey = {
  /** One option per trip leg, or fewer if no connection was found. */
  legs: LiveTripOption[];
  transfers: Transfer[];
  /** Every leg has a bus you can make. */
  complete: boolean;
  /** Arrival at the final stop (complete journeys). */
  arriveAt?: number;
};

export type TripBoard = {
  /** What the trip is centred on: now, or the next matching set time. */
  anchor: DepartureAnchor;
  /** Live predictions apply (the anchor is today). Otherwise it's the timetable. */
  live: boolean;
  /** Set-time trips: the bus just before the set time (plan.md §8 #5). */
  earlier: LiveTripOption[];
  /** From now (or the set time) on, soonest first. Cancelled ones stay, marked. */
  upcoming: LiveTripOption[];
  /** The bus to catch: the first upcoming one that isn't cancelled or skipping my stop. */
  next?: LiveTripOption;
  /** Multi-step trips: each catchable first bus with its connections, soonest first. */
  journeys?: Journey[];
  /** The journey starting with `next` (or the first complete one after it). */
  nextJourney?: Journey;
  /**
   * Multi-step trips: a board per later leg (index 0 = the trip's 2nd bus),
   * centred on `nextJourney`'s connection, so maps and the line view can show
   * those buses too.
   */
  legBoards?: TripBoard[];
};

const LOOKBACK_MS = 30 * 60_000;
const catchable = (o: LiveTripOption) => o.board.prediction.kind !== 'canceled' && o.board.prediction.kind !== 'skipped';

export function tripBoard(
  ctx: ScheduleContext,
  rt: RealtimeIndex | undefined,
  trip: Pick<SavedTrip, 'legs' | 'departure'>,
  now: number,
  { count = 5, walks = [] }: { count?: number; walks?: readonly Walk[] } = {},
): TripBoard {
  const first = firstLegBoard(ctx, rt, trip, now, count);
  if (trip.legs.length < 2) return first;
  return { ...first, ...chainJourneys(ctx, rt, trip, first, now, walks) };
}

function firstLegBoard(
  ctx: ScheduleContext,
  rt: RealtimeIndex | undefined,
  trip: Pick<SavedTrip, 'legs' | 'departure'>,
  now: number,
  count: number,
): TripBoard {
  const leg = trip.legs[0];
  const anchor = departureAnchor(trip.departure, now);
  const live = anchor.isToday;
  const merge = (o: Parameters<typeof liveTripOption>[2]) => liveTripOption(ctx, live ? rt : undefined, o, now);

  if (!leg) return { anchor, live, earlier: [], upcoming: [] };

  if (trip.departure.kind === 'now') {
    const upcoming = tripOptions(ctx, leg, { from: now - LOOKBACK_MS, limit: count + 8 })
      .map(merge)
      .filter((o) => isUpcoming(o.board.prediction, now))
      .sort((a, b) => a.board.prediction.at - b.board.prediction.at)
      .slice(0, count + 1);
    return { anchor, live, earlier: [], upcoming, next: upcoming.find(catchable) };
  }

  const { before, after } = tripOptionsAround(ctx, leg, anchor.at, { before: 1, after: count + 1 });
  const upcoming = after.map(merge);
  // Today, a bus that has already left (we're within the grace period after the set time) can't be the next one.
  const next = upcoming.find((o) => catchable(o) && (!live || isUpcoming(o.board.prediction, now)));
  return { anchor, live, earlier: before.map(merge), upcoming, next };
}

const MIN = 60_000;
/** How far back to look for a connecting bus that's running late. */
const CONNECT_LOOKBACK_MS = 30 * MIN;

/**
 * Chain each catchable first bus to the earliest bus on the next leg that
 * leaves at least TRANSFER_BUFFER_MIN after you're ready there (arrival +
 * walk), using live predictions where there are any, and so on per leg.
 */
function chainJourneys(
  ctx: ScheduleContext,
  rt: RealtimeIndex | undefined,
  trip: Pick<SavedTrip, 'legs' | 'departure'>,
  first: TripBoard,
  now: number,
  walks: readonly Walk[],
): Pick<TripBoard, 'journeys' | 'nextJourney' | 'legBoards'> {
  const starts = first.upcoming.filter(catchable);
  if (!starts.length) return { journeys: [], legBoards: [] };
  const merge = (o: Parameters<typeof liveTripOption>[2]) => liveTripOption(ctx, first.live ? rt : undefined, o, now);
  const from = Math.min(...starts.map((o) => o.board.at)) - CONNECT_LOOKBACK_MS;

  // Every leg's candidate buses, once, soonest (predicted) first.
  const legOptions = trip.legs.slice(1).map((leg) =>
    tripOptions(ctx, leg, { from, limit: 80, maxDays: 2 })
      .map(merge)
      .filter((o) => catchable(o) && (!first.live || isUpcoming(o.board.prediction, now)))
      .sort((a, b) => a.board.prediction.at - b.board.prediction.at),
  );

  const all = starts.map((start): Journey => {
    const legs = [start];
    const transfers: Transfer[] = [];
    for (let i = 0; i < legOptions.length; i++) {
      const prev = legs[legs.length - 1];
      const walk = walks[i] ?? { fromStopId: prev.alight.stopId, toStopId: prev.alight.stopId, meters: 0, minutes: 0 };
      const readyAt = prev.alight.prediction.at + walk.minutes * MIN;
      const conn = legOptions[i].find((o) => o.board.prediction.at >= readyAt + TRANSFER_BUFFER_MIN * MIN);
      if (!conn) return { legs, transfers, complete: false };
      legs.push(conn);
      transfers.push({ walk, readyAt, waitMin: Math.round((conn.board.prediction.at - readyAt) / MIN) });
    }
    return { legs, transfers, complete: true, arriveAt: legs[legs.length - 1].alight.prediction.at };
  });

  // When several first buses make the same connections, keep only the latest
  // one: same arrival, less waiting at the change.
  const connKey = (j: Journey) => j.legs.slice(1).map((o) => `${o.tripId}:${o.serviceDay}`).join('|');
  const journeys = all.filter(
    (j, i) => !j.complete || !all.slice(i + 1).some((k) => k.complete && connKey(k) === connKey(j)),
  );
  const nextJourney = journeys.find(
    (j) => j.complete && (!first.next || j.legs[0].board.prediction.at >= first.next.board.prediction.at),
  );

  // Later legs' boards, centred on the next journey's connections.
  const legBoards = legOptions.map((opts, i): TripBoard => {
    const conn = nextJourney?.legs[i + 1];
    const readyAt = nextJourney?.transfers[i]?.readyAt ?? from;
    const upcoming = opts.filter((o) => o.board.prediction.at >= readyAt).slice(0, 3);
    return { anchor: first.anchor, live: first.live, earlier: [], upcoming, next: conn };
  });

  return { journeys, nextJourney, legBoards };
}

/**
 * Tracked buses on their way to my stop (the upcoming options' vehicles),
 * soonest first. Multi-step trips add the connecting buses (legBoards).
 */
export function approachingVehicles(board: TripBoard): RtVehicle[] {
  const out = new Map<string, RtVehicle>();
  for (const b of [board, ...(board.legBoards ?? [])]) {
    for (const o of b.upcoming) {
      if (o.vehicle && catchable(o) && o.board.prediction.kind !== 'passed') out.set(o.vehicle.id, o.vehicle);
    }
  }
  return [...out.values()];
}

const stopsOf = (c: StopChoice) => (c.kind === 'stop' ? [c.stopId] : [c.fromStopId, c.toStopId]);

/**
 * Alerts that touch this trip: its routes (route-wide), its stops, and the
 * shown trips. Per-trip cancellation notices are left out, because those
 * buses already show as Canceled.
 */
export function tripAlerts(
  alerts: readonly RtAlert[],
  trip: Pick<SavedTrip, 'legs'>,
  board: TripBoard | undefined,
  now: number,
): RtAlert[] {
  if (!trip.legs.length) return [];
  const shown = board ? [board, ...(board.legBoards ?? [])].flatMap((b) => [...b.earlier, ...b.upcoming]) : [];
  return alertsFor(
    alerts,
    {
      routeIds: [...new Set(trip.legs.flatMap((l) => l.routeIds))],
      stopIds: [...new Set(trip.legs.flatMap((l) => [...stopsOf(l.board), ...stopsOf(l.alight)]))],
      tripIds: shown.map((o) => o.tripId),
    },
    now,
  ).filter((a) => !isTripCancellationAlert(a));
}

/** Where the trip starts and ends (first bus's stop, last bus's get-off stop). */
export function tripStopIds(trip: Pick<SavedTrip, 'legs'>): { board?: string; alight?: string } {
  const first = trip.legs[0];
  const last = trip.legs[trip.legs.length - 1];
  return first && last ? { board: stopsOf(first.board)[0], alight: stopsOf(last.alight)[0] } : {};
}
