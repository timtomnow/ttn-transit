import { ChevronRight, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { RouteInfo, StopInfo } from '@/data/types';
import { RouteChip } from '@/components/ui/RouteChip';
import { sectionLabel } from '@/components/wizard/parts';
import { formatDistance } from '@/lib/trip';
import { NEAR_RADIUS_M, type NearStopCatches, type Origin } from '@/lib/places';

/** "Near VIU" / "Near you", with a way to clear it. */
export function OriginBanner({
  origin,
  onClear,
  showTitle = true,
}: {
  origin: Origin;
  onClear?: () => void;
  /** False when the page title already says it ("Stops near VIU"). */
  showTitle?: boolean;
}) {
  const title = origin.kind === 'me' ? 'Near you' : `Near ${origin.place.name}`;
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        {showTitle && <h3 className="truncate font-semibold">{title}</h3>}
        <p className="text-xs text-ink-500 dark:text-ink-400">
          {origin.kind === 'me'
            ? origin.accuracyM > 150
              ? `Your location is approximate (within about ${formatDistance(origin.accuracyM)}).`
              : 'Your location stays on this device.'
            : [origin.place.category, origin.place.detail].filter(Boolean).join(' · ')}
        </p>
      </div>
      {onClear && (
        <button type="button" className="btn-ghost shrink-0 px-2 py-1 text-xs" onClick={onClear}>
          <X size={14} aria-hidden /> Clear
        </button>
      )}
    </div>
  );
}

/** '1 km', '500 m': the radius in words. */
const RADIUS = NEAR_RADIUS_M % 1000 === 0 ? `${NEAR_RADIUS_M / 1000} km` : formatDistance(NEAR_RADIUS_M);
export const nearRadiusText = RADIUS;

/** The sentence above a nearby list: what it holds and how distance is measured. */
export function nearbyNote(within: boolean, perDirection: boolean): string {
  if (!within) return `No stop is within ${RADIUS}. These are the closest (straight-line distance).`;
  return perDirection
    ? `The nearest stop for each route and direction within ${RADIUS}, closest first (straight-line distance).`
    : `Stops within ${RADIUS}, closest first (straight-line distance).`;
}

/**
 * Stops near you or a place: name, sign number, distance, and each route +
 * direction you'd catch there. Rows are buttons (`onPick`) or links (`linkTo`).
 */
export function NearbyStopList({
  items,
  stopById,
  routeById,
  onPick,
  linkTo,
}: {
  items: readonly NearStopCatches[];
  stopById: ReadonlyMap<string, StopInfo>;
  routeById: ReadonlyMap<string, RouteInfo>;
  onPick?: (stopId: string) => void;
  linkTo?: (stopId: string) => string;
}) {
  return (
    <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
      {items.map((it) => {
        const stop = stopById.get(it.stopId);
        const body = (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{stop?.name ?? it.stopId}</span>
              <span className="block text-xs text-ink-500 dark:text-ink-400">#{stop?.code ?? it.stopId}</span>
              <span className="mt-1 flex flex-col gap-1">
                {it.catches.map((c) => {
                  const r = routeById.get(c.routeId);
                  return (
                    <span key={`${c.routeId}:${c.directionId}`} className="flex min-w-0 items-center gap-1.5 text-xs">
                      {r && <RouteChip route={r} size="sm" />}
                      <span className="truncate text-ink-600 dark:text-ink-400">{sectionLabel(c, r)}</span>
                    </span>
                  );
                })}
              </span>
            </span>
            <span className="shrink-0 self-start text-right text-sm tabular-nums text-ink-600 dark:text-ink-400">
              {formatDistance(it.meters)}
            </span>
            {linkTo && <ChevronRight size={16} className="shrink-0 text-ink-300" aria-hidden />}
          </>
        );
        const cls = 'flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink-50 dark:hover:bg-ink-800/50';
        return (
          <li key={it.stopId}>
            {linkTo ? (
              <Link to={linkTo(it.stopId)} className={cls}>
                {body}
              </Link>
            ) : (
              <button type="button" className={cls} onClick={() => onPick?.(it.stopId)}>
                {body}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
