import { useMemo, useState } from 'react';
import { ArrowDown, Info, Search, X } from 'lucide-react';
import type { RouteFile, RouteInfo, StopInfo } from '@/data/types';
import { TransitMap } from '@/components/map';
import { RouteChip } from '@/components/ui/RouteChip';
import { boundsOf, routeLines, routeStops, stopPins } from '@/lib/map';
import {
  alightItems,
  alightSections,
  boardSections,
  formatDistance,
  nearSections,
  type BoardSection,
  type DraftCheck,
  type StopItem,
  type Walk,
} from '@/lib/trip';
import { FoldedStopList, SectionHeading, sectionLabel, StopRowButton } from './parts';

/**
 * Step 2: where you get on, then where you get off. The get-off list only
 * holds stops the selected routes reach after the get-on stop, so a
 * wrong-way or unreachable stop can't be picked. Both lists are headed by
 * route and direction ("40 · To Downtown") wherever the direction isn't
 * obvious, so same-named stops on opposite sides of a road can't be mixed up.
 */
export function StepStops({
  files,
  routeById,
  stopById,
  board,
  alight,
  check,
  nearby,
  legIndex = 0,
  onBoard,
  onAlight,
}: {
  files: readonly RouteFile[];
  routeById: ReadonlyMap<string, RouteInfo>;
  stopById: ReadonlyMap<string, StopInfo>;
  board?: string;
  alight?: string;
  check: DraftCheck;
  /**
   * Later buses of a multi-step trip: stops within walking distance of where
   * the previous bus drops you, nearest first. Only these can be picked.
   */
  nearby?: readonly Walk[];
  /** Which bus this is (0 = first): sets the map letters (A/B, C/D, E/F). */
  legIndex?: number;
  onBoard: (stopId: string | undefined) => void;
  onAlight: (stopId: string | undefined) => void;
}) {
  const [query, setQuery] = useState('');
  const multi = files.length > 1;
  const phase: 'board' | 'alight' | 'done' = !board ? 'board' : !alight ? 'alight' : 'done';

  const sections = useMemo(() => boardSections(files), [files]);
  // Later buses: only stops within walking distance of the previous bus's
  // stop, under one heading per route and direction you can catch there.
  const walkTo = useMemo(() => (nearby ? new Map(nearby.map((w) => [w.toStopId, w])) : undefined), [nearby]);
  const nearSecs = useMemo(() => (nearby ? nearSections(files, nearby) : []), [files, nearby]);
  const boardSecs = walkTo ? nearSecs : sections;
  const boardSet = useMemo(() => new Set(boardSecs.flatMap((s) => s.items.map((i) => i.stopId))), [boardSecs]);
  const walkNote = (stopId: string) => {
    const w = walkTo?.get(stopId);
    if (!w) return undefined;
    return w.meters === 0 ? 'Same stop · no walk' : `${formatDistance(w.meters)} · ${w.minutes} min walk`;
  };
  const alightList = useMemo(() => (board ? alightItems(files, board) : []), [files, board]);
  // A get-on stop served both ways (an exchange bay): split the list by direction.
  const alightSecs = useMemo(() => (board ? alightSections(files, board) : null), [files, board]);
  const alightSet = useMemo(() => new Set(alightList.map((i) => i.stopId)), [alightList]);

  // Map: the selected routes, their stops (only reachable ones once you're
  // picking where to get off), and the chosen pins.
  const lines = useMemo(() => routeLines(files, routeById), [files, routeById]);
  const allStops = useMemo(() => routeStops(files, stopById, routeById), [files, stopById, routeById]);
  const mapStops = useMemo(
    () =>
      phase === 'alight'
        ? { ...allStops, features: allStops.features.filter((f) => alightSet.has(f.properties.stopId)) }
        : walkTo
          ? { ...allStops, features: allStops.features.filter((f) => boardSet.has(f.properties.stopId)) }
          : allStops,
    [phase, allStops, alightSet, walkTo, boardSet],
  );
  // Letters follow the bus: A/B for the first, C/D the second, E/F the third.
  const pins = useMemo(() => stopPins({ board, alight }, stopById, legIndex), [board, alight, stopById, legIndex]);
  const bounds = useMemo(() => boundsOf(lines), [lines]);

  const pick = (stopId: string) => {
    setQuery('');
    if (phase === 'board') {
      if (boardSet.has(stopId)) onBoard(stopId);
    } else if (phase === 'alight') {
      if (alightSet.has(stopId)) onAlight(stopId);
    }
  };

  // Search: a flat list of matches from whichever list is active, each
  // saying which way(s) its bus goes when that isn't obvious.
  const activeSecs: readonly BoardSection[] = phase === 'alight' ? (alightSecs ?? []) : boardSecs;
  const candidates: StopItem[] =
    phase === 'alight' ? alightList : [...new Map(boardSecs.flatMap((s) => s.items).map((i) => [i.stopId, i])).values()];
  const directionOf = (stopId: string) => {
    const labels = activeSecs
      .filter((s) => s.twoWay && s.items.some((i) => i.stopId === stopId))
      .map((s) => {
        const label = sectionLabel(s, routeById.get(s.routeId));
        return `${routeById.get(s.routeId)?.short ?? s.routeId} ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
      });
    return labels.length ? labels.join(' · ') : undefined;
  };
  const q = query.trim().toLowerCase();
  const matches = q
    ? candidates.filter((i) => {
        const s = stopById.get(i.stopId);
        return s && (s.name.toLowerCase().includes(q) || s.code.startsWith(q));
      })
    : [];

  const chosen = (label: string, stopId: string, onChange: () => void) => (
    <div className="flex items-center gap-3 px-4 py-3">
      <span className="min-w-0 flex-1">
        <span className="label">{label}</span>
        <span className="block truncate font-semibold">{stopById.get(stopId)?.name ?? stopId}</span>
        <span className="text-xs text-ink-500">#{stopById.get(stopId)?.code ?? stopId}</span>
      </span>
      <button type="button" className="btn-ghost px-3" onClick={onChange}>
        Change
      </button>
    </div>
  );

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">
        {phase === 'board' ? 'Where do you get on?' : phase === 'alight' ? 'Where do you get off?' : 'Your stops'}
      </h2>

      {board && (
        <div className="card divide-y divide-ink-100 dark:divide-ink-800">
          {chosen('Get on at', board, () => onBoard(undefined))}
          {alight && (
            <>
              <div className="flex justify-center py-1 text-ink-400" aria-hidden>
                <ArrowDown size={16} />
              </div>
              {chosen('Get off at', alight, () => onAlight(undefined))}
            </>
          )}
        </div>
      )}

      {phase === 'done' && check.connecting.length > 0 && (
        <div className="space-y-2 text-sm">
          <p className="flex flex-wrap items-center gap-1.5 text-ink-600 dark:text-ink-400">
            {check.connecting.length > 1 ? 'Any of these routes makes this trip:' : 'This trip is on route'}
            {check.connecting.map((id) => {
              const r = routeById.get(id);
              return r && <RouteChip key={id} route={r} size="sm" />;
            })}
          </p>
          {check.dropped.length > 0 && (
            <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              <Info size={16} className="mt-0.5 shrink-0" />
              Route {check.dropped.map((id) => routeById.get(id)?.short ?? id).join(' and ')} doesn’t go between these stops,
              so it won’t be part of this trip.
            </p>
          )}
        </div>
      )}

      {phase !== 'done' && (
        <>
          <TransitMap
            className="h-52 w-full overflow-hidden rounded-2xl md:h-72"
            label="Map of the selected routes. Tap a stop to choose it."
            lines={lines}
            stops={mapStops}
            pins={pins}
            fitBounds={bounds}
            showLocate
            cooperativeGestures
            onStopClick={pick}
          />

          <div className="relative">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
            <input
              className="input pl-9 pr-9 [&::-webkit-search-cancel-button]:appearance-none"
              type="search"
              placeholder="Search stop name or number"
              aria-label="Search stops"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-ink-400"
                onClick={() => setQuery('')}
                aria-label="Clear search"
              >
                <X size={16} />
              </button>
            )}
          </div>

          {q ? (
            <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
              {matches.length === 0 && <li className="px-4 py-3 text-sm text-ink-500">No matching stops.</li>}
              {matches.slice(0, 30).map((i) => (
                <li key={i.stopId}>
                  <StopRowButton
                    item={i}
                    stop={stopById.get(i.stopId)}
                    routeById={routeById}
                    showRoutes={multi}
                    note={phase === 'board' ? walkNote(i.stopId) : undefined}
                    detail={directionOf(i.stopId)}
                    onPick={pick}
                  />
                </li>
              ))}
            </ul>
          ) : phase === 'board' && walkTo ? (
            nearSecs.length === 0 ? (
              <p className="card px-4 py-3 text-sm text-ink-500">
                None of the selected routes stops within 1 km of where you get off the previous bus.
              </p>
            ) : (
              <>
                <p className="text-xs text-ink-500 dark:text-ink-400">
                  Stops within 1 km of where you get off, nearest first. Walking time is 1 min per 100 m.
                </p>
                {nearSecs.map((s) => (
                  <section key={s.key}>
                    <SectionHeading section={s} routeById={routeById} />
                    <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
                      {s.items.map((i) => (
                        <li key={i.stopId}>
                          <StopRowButton
                            item={i}
                            stop={stopById.get(i.stopId)}
                            routeById={routeById}
                            showRoutes={multi}
                            note={walkNote(i.stopId)}
                            onPick={pick}
                          />
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </>
            )
          ) : phase === 'board' ? (
            sections.map((s) => (
              <section key={s.key}>
                <SectionHeading section={s} routeById={routeById} />
                <div className="card">
                  <FoldedStopList items={s.items} stopById={stopById} routeById={routeById} showRoutes={multi} onPick={pick} />
                </div>
              </section>
            ))
          ) : alightList.length === 0 ? (
            <p className="card px-4 py-3 text-sm text-ink-500">None of the selected routes goes anywhere from this stop.</p>
          ) : alightSecs ? (
            <>
              <p className="text-xs text-ink-500 dark:text-ink-400">
                Buses leave this stop in more than one direction. Pick your stop under the way you’re going (nearest
                first).
              </p>
              {alightSecs.map((s) => (
                <section key={s.key}>
                  <SectionHeading section={s} routeById={routeById} />
                  <div className="card">
                    <FoldedStopList items={s.items} stopById={stopById} routeById={routeById} showRoutes={multi} onPick={pick} />
                  </div>
                </section>
              ))}
            </>
          ) : (
            <section>
              <p className="mb-2 text-xs text-ink-500 dark:text-ink-400">Stops these routes reach from here, nearest first.</p>
              <div className="card">
                <FoldedStopList items={alightList} stopById={stopById} routeById={routeById} showRoutes={multi} onPick={pick} />
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
