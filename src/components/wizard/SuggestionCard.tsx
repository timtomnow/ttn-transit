import { Check, Footprints } from 'lucide-react';
import type { RouteInfo, StopInfo } from '@/data/types';
import { RouteChip } from '@/components/ui/RouteChip';
import { shortHeadsign } from '@/lib/realtime';
import { formatClock } from '@/lib/format';
import type { Suggestion } from '@/lib/suggest';
import { formatDistance, walkMinutes } from '@/lib/trip';

const minutes = (ms: number) => Math.round(ms / 60_000);

/**
 * One suggested way from A to B: when to leave and arrive, then each walk
 * and bus. When selected, each bus lists every route that makes that ride,
 * to tick together ("5 or 15").
 */
export function SuggestionCard({
  s,
  selected,
  chosenRoutes,
  alsoRoutes,
  routeById,
  stopById,
  onSelect,
  onToggleRoute,
}: {
  s: Suggestion;
  selected: boolean;
  /** Selected card: the routes ticked for each bus. */
  chosenRoutes?: readonly (readonly string[])[];
  /** Selected card: every route that makes each bus's ride. */
  alsoRoutes?: readonly (readonly string[])[];
  routeById: ReadonlyMap<string, RouteInfo>;
  stopById: ReadonlyMap<string, StopInfo>;
  onSelect: () => void;
  onToggleRoute: (leg: number, routeId: string) => void;
}) {
  const stopName = (id: string) => stopById.get(id)?.name ?? id;
  const buses = s.legs.length;
  const walk = (m: number) => (
    <li className="flex items-center gap-2 text-ink-500 dark:text-ink-400">
      <Footprints size={14} className="shrink-0" aria-hidden />
      Walk {formatDistance(m)} ({walkMinutes(m)} min)
    </li>
  );
  return (
    <div className={`card overflow-hidden ${selected ? 'border-accent ring-1 ring-accent' : ''}`}>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className="block w-full space-y-2 p-4 text-left hover:bg-ink-50 dark:hover:bg-ink-800/50"
      >
        <div className="flex items-start gap-3">
          <span className="min-w-0 flex-1">
            <span className="block font-semibold tabular-nums">
              {formatClock(s.leave)} → {formatClock(s.arrive)}
            </span>
            <span className="block text-xs text-ink-500 dark:text-ink-400">
              {minutes(s.arrive - s.leave)} min · {buses} bus{buses > 1 ? 'es' : ''}
              {s.preferred && ' · uses your route'}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {s.legs.map((l, i) => (
              <span key={i} className="flex items-center gap-1">
                {i > 0 && <span className="text-ink-400" aria-hidden>›</span>}
                {(chosenRoutes?.[i] ?? l.routeIds).map((id) => {
                  const r = routeById.get(id);
                  return r && <RouteChip key={id} route={r} size="sm" />;
                })}
              </span>
            ))}
          </span>
          <span
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
              selected ? 'border-accent bg-accent text-accent-fg' : 'border-ink-300 dark:border-ink-600'
            }`}
            aria-hidden
          >
            {selected && <Check size={12} strokeWidth={3} />}
          </span>
        </div>
        <ol className="space-y-1.5 text-sm">
          {s.legs.map((l, i) => {
            const r = routeById.get(l.routeIds[0]);
            const toward = r ? shortHeadsign(l.headsign, r.long) : l.headsign;
            return (
              <li key={i} className="space-y-1.5">
                {l.walkBeforeM > 0 && <ol>{walk(l.walkBeforeM)}</ol>}
                <div>
                  <span className="font-medium">
                    {formatClock(l.depart)} {stopName(l.board)}
                  </span>
                  <span className="block text-xs text-ink-500 dark:text-ink-400">
                    Bus toward {toward} · get off {formatClock(l.arrive)} at {stopName(l.alight)}
                  </span>
                </div>
              </li>
            );
          })}
          {s.walkAfterM > 0 && walk(s.walkAfterM)}
        </ol>
      </button>

      {selected && alsoRoutes && chosenRoutes && alsoRoutes.some((o) => o.length > 1) && (
        <div className="space-y-2 border-t border-ink-100 p-4 dark:border-ink-800">
          {s.legs.map((l, i) => {
            const options = alsoRoutes[i] ?? l.routeIds;
            return (
              <div key={i}>
                <p className="text-xs text-ink-600 dark:text-ink-400">
                  {buses > 1 ? `Bus ${i + 1}: ` : ''}
                  {options.length > 1
                    ? 'These routes all make this ride. Tick every one you’d take (whichever comes first):'
                    : 'Only this route makes this ride.'}
                </p>
                {options.length > 1 && (
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {options.map((id) => {
                      const r = routeById.get(id);
                      const on = chosenRoutes[i]?.includes(id) ?? false;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="checkbox"
                          aria-checked={on}
                          aria-label={`Route ${r?.short ?? id}`}
                          onClick={() => onToggleRoute(i, id)}
                          className={`flex items-center gap-1.5 rounded-xl border-2 px-2 py-1 ${
                            on ? 'border-accent bg-accent/10' : 'border-ink-200 opacity-70 dark:border-ink-700'
                          }`}
                        >
                          {r && <RouteChip route={r} size="sm" />}
                          {on && <Check size={14} className="text-accent" aria-hidden />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
