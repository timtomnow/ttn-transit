import { Check } from 'lucide-react';
import type { RouteInfo, StopInfo } from '@/data/types';
import { RouteChip } from '@/components/ui/RouteChip';
import { shortHeadsign } from '@/lib/realtime';
import type { DirectionId, RouteDirection } from '@/lib/trip';

/**
 * Step 1: pick one or more routes. More than one = "whichever comes first".
 * Later buses list a two-way route once per direction you can catch nearby
 * ("40 · to Downtown", "40 · to Woodgrove").
 */
export function StepRoutes({
  routes,
  isSelected,
  directions,
  favourites,
  boardStop,
  near,
  onToggle,
}: {
  routes: readonly RouteInfo[];
  /** Is this route (this direction, for a direction row) ticked? */
  isSelected: (routeId: string, dir?: DirectionId) => boolean;
  /** Later buses: route id → the directions to offer as separate rows. */
  directions?: ReadonlyMap<string, readonly RouteDirection[]>;
  favourites: readonly string[];
  /** Came from "Create trip from this stop": show that stop's routes first. */
  boardStop?: StopInfo;
  /** Later buses of a multi-step trip: routes that stop within walking distance, nearest first. */
  near?: { title: string; routeIds: readonly string[] };
  /** `dir` = the row's direction; `offered` = every direction shown for that route. */
  onToggle: (routeId: string, dir?: DirectionId, offered?: readonly DirectionId[]) => void;
}) {
  const atStop = near
    ? near.routeIds.map((id) => routes.find((r) => r.id === id)).filter((r): r is RouteInfo => !!r)
    : boardStop
      ? routes.filter((r) => boardStop.routes.includes(r.id))
      : [];
  const atTitle = near ? near.title : boardStop ? `At ${boardStop.name}` : '';
  const favs = routes.filter((r) => favourites.includes(r.id) && !atStop.includes(r));
  const sections = [
    ...(atStop.length ? [{ title: atTitle, list: atStop }] : []),
    ...(favs.length ? [{ title: 'Favourites', list: favs }] : []),
    { title: atStop.length || favs.length ? 'All routes' : '', list: routes },
  ];

  const row = (r: RouteInfo, dir?: DirectionId, label?: string, offered?: readonly DirectionId[]) => {
    const on = isSelected(r.id, dir);
    return (
      <li key={`${r.id}:${dir ?? ''}`}>
        <button
          type="button"
          role="checkbox"
          aria-checked={on}
          onClick={() => onToggle(r.id, dir, offered)}
          className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink-50 dark:hover:bg-ink-800/50 ${on ? 'bg-accent/10' : ''}`}
        >
          <RouteChip route={r} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{label ?? r.long}</span>
            {label && <span className="block truncate text-xs text-ink-500 dark:text-ink-400">{r.long}</span>}
          </span>
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${
              on ? 'border-accent bg-accent text-accent-fg' : 'border-ink-300 dark:border-ink-600'
            }`}
          >
            {on && <Check size={14} strokeWidth={3} />}
          </span>
        </button>
      </li>
    );
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">{near ? 'Which route next?' : 'Which bus routes?'}</h2>
        <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">
          Pick more than one if any of them works for you, e.g. “5 or 15, whichever comes first”.
          {directions?.size ? ' Routes that run both ways are listed once per direction: pick the way you’re going.' : ''}
        </p>
      </div>

      {sections.map((s) => (
        <section key={s.title}>
          {s.title && <h3 className="label mb-2">{s.title}</h3>}
          <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
            {s.list.flatMap((r) => {
              const dirs = directions?.get(r.id) ?? [];
              if (!dirs.length) return [row(r)];
              const offered = dirs.map((d) => d.directionId);
              return dirs.map((d) => row(r, d.directionId, capitalize(shortHeadsign(d.headsign, r.long)), offered));
            })}
          </ul>
        </section>
      ))}

    </div>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
