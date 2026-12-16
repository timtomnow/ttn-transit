import { useMemo } from 'react';
import type { SavedTrip } from '@/types';
import { useSchedule } from '@/data/hooks';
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

  const boards = useMemo(() => {
    if (!ctx || !trips) return undefined;
    const out = new Map<string, { board: TripBoard; alertCount: number }>();
    for (const t of trips) {
      const board = tripBoard(ctx, rt.index, t, now, { count });
      out.set(t.id, { board, alertCount: rt.index ? tripAlerts(rt.index.data.alerts, t, board, now).length : 0 });
    }
    return out;
  }, [ctx, trips, rt.index, now, count]);

  return { boards, rt, now, ctx };
}
