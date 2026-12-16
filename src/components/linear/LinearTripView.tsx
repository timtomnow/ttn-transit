// The linear trip view (Phase 9): a vertical line of stops from a few before
// my stop to where I get off, with the approaching buses gliding down it.
// All placement comes from lib/realtime/linear; this only draws.

import type { RouteInfo, StopInfo } from '@/data/types';
import type { LinearBus, LinearLine, LiveTripOption } from '@/lib/realtime';
import { RouteChip } from '@/components/ui/RouteChip';
import { routeColors } from '@/lib/map';
import { formatClock, formatEta } from '@/lib/format';

/** Row heights (px): labelled rows (timed stops, mine) and plain ticks. */
const LABEL_ROW = 44;
const TICK_ROW = 18;
/** Room at the top for buses further back than the line shows. */
const TOP_GUTTER = 8;
/** Rail position from the left (ETAs go in the gutter to its left). */
const RAIL_X = 76;

const distance = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(50, Math.round(m / 50) * 50)} m`);

export function LinearTripView({
  line,
  buses,
  cancelled,
  stopById,
  routeById,
  now,
  stale,
  boardSkipped,
  alightSkipped,
}: {
  line: LinearLine;
  buses: LinearBus[];
  /** Upcoming cancelled trips, shown above the line. */
  cancelled: LiveTripOption[];
  stopById: ReadonlyMap<string, StopInfo>;
  routeById: ReadonlyMap<string, RouteInfo>;
  now: number;
  /** Live data delayed: buses drawn faded. */
  stale: boolean;
  /** The soonest bus isn't stopping at my get-on / get-off stop. */
  boardSkipped: boolean;
  alightSkipped: boolean;
}) {
  const rail = routeColors(routeById.get(line.routeId)).color;
  const labelled = (i: number) => line.stops[i].timepoint || line.stops[i].role === 'board' || line.stops[i].role === 'alight';

  // Row tops and centres, in px.
  const tops: number[] = [];
  let y = TOP_GUTTER;
  line.stops.forEach((_, i) => {
    tops.push(y);
    y += labelled(i) ? LABEL_ROW : TICK_ROW;
  });
  const height = y + 8;
  const centre = (i: number) => tops[i] + (labelled(i) ? LABEL_ROW : TICK_ROW) / 2;
  const yOfSlot = (slot: number) => {
    const lo = Math.floor(slot);
    const hi = Math.min(line.stops.length - 1, Math.ceil(slot));
    return centre(lo) + (centre(hi) - centre(lo)) * (slot - lo);
  };

  const onLine = buses.filter((b) => b.slot >= 0);
  const further = buses.filter((b) => b.slot < 0);
  const lastIndex = line.stops.length - 1;

  return (
    <div className="card p-4">
      {cancelled.length > 0 && (
        <p className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-300">
          Cancelled:
          {cancelled.map((o) => {
            const r = routeById.get(o.routeId);
            return (
              <span key={`${o.tripId}:${o.serviceDay}`} className="flex items-center gap-1 line-through">
                {r && <RouteChip route={r} size="sm" />}
                {formatClock(o.board.at)}
              </span>
            );
          })}
        </p>
      )}

      {further.length > 0 && (
        <ul className="mb-2 space-y-1 text-sm text-ink-600 dark:text-ink-400" aria-label="Buses further away">
          {further.map((b) => {
            const r = routeById.get(b.routeId);
            return (
              <li key={b.vehicleId} className={`flex items-center gap-2 ${stale ? 'opacity-50' : ''}`}>
                <span aria-hidden>↑</span>
                {r && <RouteChip route={r} size="sm" />}
                {distance(b.toGoM)} away · {formatEta(b.option.board.prediction.at, now)} to your stop
              </li>
            );
          })}
        </ul>
      )}

      <div className="relative" style={{ height }} role="list" aria-label="Stops on your trip, with buses on their way">
        {/* The line: faded before my stop, bold in route colour for my ride. */}
        <span
          className="absolute w-1 rounded-full bg-ink-200 dark:bg-ink-700"
          style={{ left: RAIL_X - 2, top: centre(0), height: centre(line.boardSlot) - centre(0) }}
          aria-hidden
        />
        <span
          className="absolute w-1.5 rounded-full"
          style={{ left: RAIL_X - 3, top: centre(line.boardSlot), height: centre(lastIndex) - centre(line.boardSlot), backgroundColor: rail }}
          aria-hidden
        />

        {line.stops.map((s, i) => {
          const name = stopById.get(s.stopId)?.name ?? s.stopId;
          const mine = s.role === 'board' || s.role === 'alight';
          const skipped = (s.role === 'board' && boardSkipped) || (s.role === 'alight' && alightSkipped);
          const before = s.role === 'before';
          if (!labelled(i)) {
            return (
              <span
                key={`${s.stopId}:${i}`}
                role="listitem"
                aria-label={name}
                className={`absolute h-0.5 w-3 ${before ? 'bg-ink-300 dark:bg-ink-600' : ''}`}
                style={{ left: RAIL_X - 6, top: centre(i) - 1, ...(before ? {} : { backgroundColor: rail }) }}
              />
            );
          }
          return (
            <div
              key={`${s.stopId}:${i}`}
              role="listitem"
              className="absolute right-0 flex items-center"
              style={{ top: tops[i], height: LABEL_ROW, left: RAIL_X - 8 }}
            >
              <span
                className={`h-4 w-4 shrink-0 rounded-full border-[3px] bg-white dark:bg-ink-900 ${mine ? 'h-5 w-5 -ml-0.5' : ''} ${
                  before ? 'border-ink-300 dark:border-ink-600' : ''
                }`}
                style={{ borderColor: before ? undefined : rail }}
                aria-hidden
              />
              <span className="ml-3 min-w-0 flex-1">
                <span
                  className={`block truncate text-sm ${mine ? 'font-semibold' : before ? 'text-ink-500 dark:text-ink-400' : 'font-medium'}`}
                >
                  {name}
                </span>
                {(mine || skipped) && (
                  <span className="flex items-center gap-1.5 text-xs">
                    {mine && (
                      <span className="font-semibold text-accent">{s.role === 'board' ? 'You get on' : 'You get off'}</span>
                    )}
                    {skipped && <span className="font-semibold text-amber-700 dark:text-amber-400">Not stopping</span>}
                  </span>
                )}
              </span>
            </div>
          );
        })}

        {/* Buses: glide to each new position (no motion if reduced motion is on). */}
        {onLine.map((b) => {
          const r = routeById.get(b.routeId);
          const { color, textColor } = routeColors(r);
          return (
            <div
              key={b.vehicleId}
              role="listitem"
              aria-label={`Route ${r?.short ?? ''} bus, ${distance(b.toGoM)} away, ${formatEta(b.option.board.prediction.at, now)} to your stop`}
              className={`absolute left-0 flex items-center transition-[top] duration-1000 ease-in-out motion-reduce:transition-none ${stale ? 'opacity-50' : ''}`}
              style={{ top: yOfSlot(b.slot) - 14, width: RAIL_X + 14 }}
            >
              {/* Sized so the 28 px disc's centre sits on the rail. */}
              <span className="shrink-0 pr-1.5 text-right text-xs font-semibold tabular-nums" style={{ width: RAIL_X - 14 }}>
                {formatEta(b.option.board.prediction.at, now)}
              </span>
              <span
                className="flex h-7 min-w-7 items-center justify-center rounded-full px-1 text-xs font-bold shadow ring-2 ring-white dark:ring-ink-900"
                style={{ backgroundColor: color, color: textColor }}
              >
                {r?.short ?? '?'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
