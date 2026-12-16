// "Which buses get me from A to B?" for one either/or leg (e.g. 5 or 15).

import type { Pattern } from '@/data/types';
import type { StopChoice, TripLeg } from '@/types';
import {
  arrOffset,
  depOffset,
  indexesOf,
  runsOn,
  scanDays,
  selectRoutes,
  type ScheduleContext,
} from './context';

/** A stop choice resolved onto a pattern: [first, last] index (equal for a single stop). */
type Span = { first: number; last: number };

/**
 * Where a StopChoice sits on a pattern. A single stop may appear twice (loops).
 * 'between' means from timed stop X to timed stop Y, in travel order.
 */
export function spansOf(p: Pattern, choice: StopChoice): Span[] {
  if (choice.kind === 'stop') return indexesOf(p, choice.stopId).map((i) => ({ first: i, last: i }));
  const spans: Span[] = [];
  for (const a of indexesOf(p, choice.fromStopId)) {
    const b = indexesOf(p, choice.toStopId).find((j) => j >= a);
    if (b !== undefined) spans.push({ first: a, last: b });
  }
  return spans;
}

/**
 * The board/alight positions to use on a pattern, or null if the pattern
 * doesn't go from board to alight. The bus must reach the alight span after
 * leaving the board span. With several valid pairs (loops), take the shortest
 * ride.
 */
export function legSpanOnPattern(p: Pattern, leg: Pick<TripLeg, 'board' | 'alight'>) {
  let best: { board: Span; alight: Span } | null = null;
  for (const board of spansOf(p, leg.board)) {
    if (board.first === p.stopIds.length - 1) continue; // can't board at the terminus
    for (const alight of spansOf(p, leg.alight)) {
      if (alight.first <= board.last) continue;
      if (!best || alight.first - board.last < best.alight.first - best.board.last) {
        best = { board, alight };
      }
    }
  }
  return best;
}

export type TripOptionStop = {
  stopId: string;
  index: number;
  sec: number;
  at: number;
  /** For a 'between' choice: when the bus reaches the end of the span. */
  windowEndSec?: number;
  windowEndAt?: number;
  timepoint: boolean;
};

export type TripOption = {
  routeId: string;
  patternId: string;
  directionId: 0 | 1;
  headsign: string;
  /** Not stable: realtime matching only, never persist. */
  tripId: string;
  blockId: string;
  serviceDay: string;
  startSec: number;
  /** Index into the pattern's timings (internal; for realtime merging). */
  timing: number;
  board: TripOptionStop;
  alight: TripOptionStop;
  rideSec: number;
  /** Sort key: when this option is "due" (board time, or end of board window). */
  at: number;
};

export type TripOptionsParams = {
  from: number;
  limit?: number;
  maxDays?: number;
};

export function tripOptions(
  ctx: ScheduleContext,
  leg: TripLeg,
  { from, limit = 5, maxDays }: TripOptionsParams,
): TripOption[] {
  // Resolve board/alight per pattern once, not per day.
  const plans = selectRoutes(ctx, leg.routeIds).flatMap((route) =>
    route.patterns.flatMap((p) => {
      const span = legSpanOnPattern(p, leg);
      return span ? [{ routeId: route.routeId, p, ...span }] : [];
    }),
  );

  return scanDays(
    ctx,
    from,
    limit,
    (ymd, dayStart) => {
      const out: TripOption[] = [];
      for (const { routeId, p, board, alight } of plans) {
        for (const [startSec, timing, serviceId, tripId, blockId] of p.trips) {
          if (!runsOn(ctx, serviceId, ymd)) continue;
          const bSec = startSec + depOffset(p, timing, board.first);
          const bEnd = startSec + depOffset(p, timing, board.last);
          const aSec = startSec + arrOffset(p, timing, alight.first);
          const aEnd = startSec + arrOffset(p, timing, alight.last);
          const toMs = (s: number) => dayStart + s * 1000;
          const stop = (span: Span, sec: number, end: number): TripOptionStop => ({
            stopId: p.stopIds[span.first],
            index: span.first,
            sec,
            at: toMs(sec),
            ...(span.last !== span.first ? { windowEndSec: end, windowEndAt: toMs(end) } : {}),
            timepoint: p.timepoint[span.first] === 1,
          });
          out.push({
            routeId,
            patternId: p.id,
            directionId: p.directionId,
            headsign: p.headsign,
            tripId,
            blockId,
            serviceDay: ymd,
            startSec,
            timing,
            board: stop(board, bSec, bEnd),
            alight: stop(alight, aSec, aEnd),
            rideSec: aSec - bSec,
            // A 'between' board stays catchable until the bus leaves the span.
            at: toMs(bEnd),
          });
        }
      }
      return out;
    },
    maxDays,
  );
}

/**
 * Options around an anchor time: `before` that already left (useful when the
 * bus is running late) plus `after` upcoming ones.
 */
export function tripOptionsAround(
  ctx: ScheduleContext,
  leg: TripLeg,
  anchor: number,
  { before = 1, after = 3, lookbackMin = 120 } = {},
): { before: TripOption[]; after: TripOption[] } {
  const upcoming = tripOptions(ctx, leg, { from: anchor, limit: after });
  const earlier =
    before > 0
      ? tripOptions(ctx, leg, { from: anchor - lookbackMin * 60_000, limit: 500, maxDays: 1 })
          .filter((o) => o.at < anchor)
          .slice(-before)
      : [];
  return { before: earlier, after: upcoming };
}
