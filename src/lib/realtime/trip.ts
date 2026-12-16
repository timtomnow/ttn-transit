// A saved trip's "board" (plan.md Phase 8): the next bus to my stop, the
// options after it, and the buses on their way. Pure.

import type { RtAlert, RtVehicle } from '@/data/realtimeTypes';
import type { SavedTrip, StopChoice } from '@/types';
import { departureAnchor, tripOptions, tripOptionsAround, type DepartureAnchor, type ScheduleContext } from '@/lib/schedule';
import { alertsFor, isTripCancellationAlert } from './alerts';
import type { RealtimeIndex } from './match';
import { isUpcoming, liveTripOption, type LiveTripOption } from './merge';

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
};

const LOOKBACK_MS = 30 * 60_000;
const catchable = (o: LiveTripOption) => o.board.prediction.kind !== 'canceled' && o.board.prediction.kind !== 'skipped';

export function tripBoard(
  ctx: ScheduleContext,
  rt: RealtimeIndex | undefined,
  trip: Pick<SavedTrip, 'legs' | 'departure'>,
  now: number,
  { count = 5 }: { count?: number } = {},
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

/** Tracked buses on their way to my stop (the upcoming options' vehicles), soonest first. */
export function approachingVehicles(board: TripBoard): RtVehicle[] {
  const out = new Map<string, RtVehicle>();
  for (const o of board.upcoming) {
    if (o.vehicle && catchable(o) && o.board.prediction.kind !== 'passed') out.set(o.vehicle.id, o.vehicle);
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
  const leg = trip.legs[0];
  if (!leg) return [];
  const tripIds = board ? [...board.earlier, ...board.upcoming].map((o) => o.tripId) : [];
  return alertsFor(alerts, { routeIds: leg.routeIds, stopIds: [...stopsOf(leg.board), ...stopsOf(leg.alight)], tripIds }, now).filter(
    (a) => !isTripCancellationAlert(a),
  );
}

/** Every stop id a trip uses (for pins and lookups). */
export function tripStopIds(trip: Pick<SavedTrip, 'legs'>): { board?: string; alight?: string } {
  const leg = trip.legs[0];
  return leg ? { board: stopsOf(leg.board)[0], alight: stopsOf(leg.alight)[0] } : {};
}
