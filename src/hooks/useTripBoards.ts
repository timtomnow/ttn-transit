import { useMemo } from 'react';
import type { SavedTrip } from '@/types';
import { useSchedule, useStops } from '@/data/hooks';
import { formatClock } from '@/lib/format';
import { shortStopName, tripWalks } from '@/lib/trip';
import { useNow, useRealtime } from '@/hooks/useRealtime';
import { tripAlerts, tripBoard, type TripBoard } from '@/lib/realtime';

/**
 * The next bus (and alerts) for several saved trips at once: one schedule
 * load and one live poll for all their routes together.
 */
export function useTripBoards(trips: readonly SavedTrip[] | undefined, count = 1) {
  const routeIds = useMemo(
    () => (trips ? [...new Set(trips.flatMap((t) => t.legs.flatMap((l) => l.routeIds)))].sort() : []),
    [trips],
  );
  const { data: ctx } = useSchedule(routeIds.length ? routeIds : null);
  const rt = useRealtime(routeIds.length ? routeIds : null);
  const now = useNow(rt.clockOffsetMs, 15_000);
  const { data: stops } = useStops();
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);

  const boards = useMemo(() => {
    if (!ctx || !trips) return undefined;
    const out = new Map<string, { board: TripBoard; alertCount: number }>();
    for (const t of trips) {
      const board = tripBoard(ctx, rt.index, t, now, { count, walks: tripWalks(t, stopById) });
      out.set(t.id, { board, alertCount: rt.index ? tripAlerts(rt.index.data.alerts, t, board, now).length : 0 });
    }
    return out;
  }, [ctx, trips, rt.index, now, count, stopById]);

  return { boards, rt, now, ctx };
}

/**
 * What a trip card shows as the bus to catch, and its "gets to" line. Multi-step
 * trips lead with the first bus of the next journey you can complete, and say
 * when you arrive at the end and how many changes it takes.
 */
export function cardBus(
  trip: SavedTrip,
  board: TripBoard | undefined,
  stopName: (id: string) => string | undefined,
): { option: TripBoard['next']; alightName?: string; detail?: string } {
  const last = trip.legs[trip.legs.length - 1]?.alight;
  const lastName = last?.kind === 'stop' ? stopName(last.stopId) : undefined;
  if (trip.legs.length < 2) return { option: board?.next, alightName: lastName && shortStopName(lastName) };
  // Multi-step: the card already names the final stop in the trip summary above.
  const j = board?.nextJourney;
  const changes = trip.legs.length - 1;
  return {
    option: j?.legs[0] ?? board?.next,
    detail:
      j?.arriveAt
        ? `Arrive ${formatClock(j.arriveAt)} · ${changes} change${changes === 1 ? '' : 's'}`
        : board
          ? 'No connecting bus found'
          : undefined,
  };
}
