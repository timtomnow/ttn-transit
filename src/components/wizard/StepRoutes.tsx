import { Check } from 'lucide-react';
import type { RouteInfo, StopInfo } from '@/data/types';
import { RouteChip } from '@/components/ui/RouteChip';

/** Step 1: pick one or more routes. More than one = "whichever comes first". */
export function StepRoutes({
  routes,
  selected,
  favourites,
  boardStop,
  near,
  onToggle,
}: {
  routes: readonly RouteInfo[];
  selected: readonly string[];
  favourites: readonly string[];
  /** Came from "Create trip from this stop": show that stop's routes first. */
  boardStop?: StopInfo;
  /** Later buses of a multi-step trip: routes that stop within walking distance, nearest first. */
  near?: { title: string; routeIds: readonly string[] };
  onToggle: (routeId: string) => void;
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

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">{near ? 'Which route next?' : 'Which bus routes?'}</h2>
        <p className="mt-1 text-sm text-ink-600 dark:text-ink-400">
          Pick more than one if any of them works for you, e.g. “5 or 15, whichever comes first”.
        </p>
      </div>

      {sections.map((s) => (
        <section key={s.title}>
          {s.title && <h3 className="label mb-2">{s.title}</h3>}
          <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
            {s.list.map((r) => {
              const on = selected.includes(r.id);
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() => onToggle(r.id)}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink-50 dark:hover:bg-ink-800/50 ${on ? 'bg-accent/10' : ''}`}
                  >
                    <RouteChip route={r} />
                    <span className="min-w-0 flex-1 truncate font-medium">{r.long}</span>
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
            })}
          </ul>
        </section>
      ))}

    </div>
  );
}
