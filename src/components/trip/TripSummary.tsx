import { ArrowRight } from 'lucide-react';
import type { RouteInfo, StopInfo } from '@/data/types';
import type { SavedTrip } from '@/types';
import { RouteChip } from '@/components/ui/RouteChip';
import { formatDays } from '@/lib/trip';
import { formatHhmm } from '@/lib/format';

const stopIdOf = (c: SavedTrip['legs'][number]['board']) => (c.kind === 'stop' ? c.stopId : c.fromStopId);

/** Routes (either/or), from → to, and when: the facts of a saved trip. */
export function TripSummary({
  trip,
  routeById,
  stopById,
  compact = false,
}: {
  trip: SavedTrip;
  routeById: ReadonlyMap<string, RouteInfo>;
  stopById: ReadonlyMap<string, StopInfo>;
  compact?: boolean;
}) {
  const leg = trip.legs[0];
  const last = trip.legs[trip.legs.length - 1];
  if (!leg || !last) return null;
  const when =
    trip.departure.kind === 'now' ? 'Now' : `${formatHhmm(trip.departure.time)} · ${formatDays(trip.departure.days)}`;
  return (
    <div className={`space-y-1.5 ${compact ? 'text-sm' : ''}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        {trip.legs.map((l, k) => (
          <span key={k} className="flex items-center gap-1.5">
            {k > 0 && <span className="text-ink-500 dark:text-ink-400" aria-label="then">›</span>}
            {l.routeIds.map((id, i) => {
              const r = routeById.get(id);
              return (
                <span key={id} className="flex items-center gap-1.5">
                  {i > 0 && <span className="text-xs text-ink-500 dark:text-ink-400">or</span>}
                  {r && <RouteChip route={r} size="sm" />}
                </span>
              );
            })}
          </span>
        ))}
        <span className="ml-1 text-xs text-ink-500 dark:text-ink-400">{when}</span>
      </div>
      <p className="text-ink-600 dark:text-ink-400">
        {stopById.get(stopIdOf(leg.board))?.name ?? stopIdOf(leg.board)}
        <ArrowRight size={14} className="mx-1 inline text-ink-400" aria-label="to" />
        {stopById.get(stopIdOf(last.alight))?.name ?? stopIdOf(last.alight)}
      </p>
    </div>
  );
}
