import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, Info, Search, X } from 'lucide-react';
import type { RouteFile, RouteInfo, StopInfo } from '@/data/types';
import { TransitMap } from '@/components/map';
import { RouteChip } from '@/components/ui/RouteChip';
import { boundsOf, latLonPoints, placePin, routeLines, routeStops, stopPins } from '@/lib/map';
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
import { distanceFrom, NEAR_RADIUS_M, FALLBACK_COUNT, originPoints, type Origin } from '@/lib/places';
import { useGeolocation } from '@/hooks/useGeolocation';
import { usePlaceSearch } from '@/hooks/usePlaceSearch';
import { GeoMessage, NearMeButton } from '@/components/places/NearMeButton';
import { nearbyNote, nearRadiusText, OriginBanner } from '@/components/places/NearbyStopList';
import { PlaceHits } from '@/components/places/PlaceHits';
import { FoldedStopList, SectionHeading, sectionLabel, StopRowButton } from './parts';

/** The get-on list near a place keeps this many stops per route and direction. */
const NEAR_PER_SECTION = 3;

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

  // Phase 14: "near me" (get on, first bus only) and "near a place" (both
  // lists). The origin belongs to the list it was chosen for, so it's
  // cleared when you move from getting on to getting off.
  const [origin, setOrigin] = useState<Origin>();
  const geo = useGeolocation();
  const { hits: placeHits } = usePlaceSearch(query, { limit: 5 });
  const canNearMe = !nearby;
  const resetGeo = geo.reset;
  useEffect(() => {
    setOrigin(undefined);
    resetGeo();
  }, [phase, resetGeo]);
  useEffect(() => {
    if (geo.status === 'ok' && geo.point) setOrigin({ kind: 'me', point: geo.point, accuracyM: geo.accuracyM ?? 0 });
  }, [geo.status, geo.point, geo.accuracyM]);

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

  // Distances from the origin to the stops of the active list.
  const originDist = useMemo(() => {
    if (!origin) return undefined;
    const pts = originPoints(origin);
    const ids = phase === 'alight' ? alightSet : boardSet;
    const out = new Map<string, number>();
    for (const id of ids) {
      const st = stopById.get(id);
      if (st) out.set(id, Math.round(distanceFrom(pts, st.lat, st.lon)));
    }
    return out;
  }, [origin, phase, alightSet, boardSet, stopById]);
  const originNear = useMemo(() => {
    if (!originDist) return undefined;
    const sorted = [...originDist].map(([toStopId, meters]) => ({ toStopId, meters })).sort((a, b) => a.meters - b.meters || a.toStopId.localeCompare(b.toStopId));
    const within = sorted.filter((w) => w.meters <= NEAR_RADIUS_M);
    return within.length ? { list: within, within: true } : { list: sorted.slice(0, FALLBACK_COUNT), within: false };
  }, [originDist]);
  // Get on near the origin: per route and direction, the few nearest stops.
  const originBoardSecs = useMemo(
    () =>
      originNear && phase === 'board'
        ? nearSections(files, originNear.list).map((sec) => ({ ...sec, items: sec.items.slice(0, NEAR_PER_SECTION) }))
        : [],
    [originNear, phase, files],
  );
  // Get off near the origin: the reachable stops, closest first.
  const originAlight = useMemo(() => {
    if (!originNear || phase !== 'alight') return [];
    const byId = new Map(alightList.map((i) => [i.stopId, i]));
    return originNear.list.map((w) => byId.get(w.toStopId)).filter((i): i is StopItem => !!i);
  }, [originNear, phase, alightList]);
  const distNote = (stopId: string) => {
    const m = originDist?.get(stopId);
    return m === undefined ? undefined : formatDistance(m);
  };

  // Map: the selected routes, their stops (only reachable ones once you're
  // picking where to get off), and the chosen pins.
  const lines = useMemo(() => routeLines(files, routeById), [files, routeById]);
  const allStops = useMemo(() => routeStops(files, stopById, routeById), [files, stopById, routeById]);
  const originIds = useMemo(
    () => (originNear ? new Set(originNear.list.map((w) => w.toStopId)) : undefined),
    [originNear],
  );
  const mapStops = useMemo(
    () =>
      originIds
        ? { ...allStops, features: allStops.features.filter((f) => originIds.has(f.properties.stopId)) }
        : phase === 'alight'
        ? { ...allStops, features: allStops.features.filter((f) => alightSet.has(f.properties.stopId)) }
        : walkTo
          ? { ...allStops, features: allStops.features.filter((f) => boardSet.has(f.properties.stopId)) }
          : allStops,
    [originIds, phase, allStops, alightSet, walkTo, boardSet],
  );
  // Letters follow the bus: A/B for the first, C/D the second, E/F the third.
  const placeAt = useMemo(
    () => (origin?.kind === 'place' ? placePin(origin.place.name, [...origin.place.points]) : undefined),
    [origin],
  );
  const pins = useMemo(() => {
    const p = stopPins({ board, alight }, stopById, legIndex);
    return placeAt ? { ...p, features: [...p.features, ...placeAt.features] } : p;
  }, [board, alight, stopById, legIndex, placeAt]);
  const bounds = useMemo(
    () =>
      origin && mapStops.features.length
        ? boundsOf(mapStops, placeAt ?? latLonPoints(origin.kind === 'me' ? [origin.point] : []))
        : boundsOf(lines),
    [origin, mapStops, placeAt, lines],
  );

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

          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
              <input
                className="input pl-9 pr-9 [&::-webkit-search-cancel-button]:appearance-none"
                type="search"
                placeholder="Stop or place"
                aria-label="Search stops or a place"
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
            {phase === 'board' && canNearMe && (
              <NearMeButton
                status={geo.status}
                label="Near me"
                className="btn-secondary shrink-0"
                onClick={() => {
                  setQuery('');
                  geo.request();
                }}
              />
            )}
          </div>
          <GeoMessage status={geo.status} />

          {q ? (
            <div className="space-y-3">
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
            {placeHits.length > 0 && (
              <section>
                <h3 className="label mb-2">
                  {phase === 'alight' ? 'Get off near a place or street' : 'Get on near a place or street'}
                </h3>
                <PlaceHits
                  hits={placeHits}
                  onPick={(h) => {
                    setQuery('');
                    geo.reset();
                    setOrigin({ kind: 'place', place: h.place });
                  }}
                />
              </section>
            )}
            </div>
          ) : origin && originNear ? (
            <div className="space-y-3">
              <OriginBanner
                origin={origin}
                onClear={() => {
                  setOrigin(undefined);
                  geo.reset();
                }}
              />
              {phase === 'board' ? (
                originBoardSecs.length === 0 ? (
                  <p className="card px-4 py-3 text-sm text-ink-500">None of the selected routes stops near here.</p>
                ) : (
                  <>
                    <p className="text-xs text-ink-500 dark:text-ink-400">
                      {originNear.within
                        ? `Stops within ${nearRadiusText}: the ${NEAR_PER_SECTION} closest for each route and direction (straight-line distance).`
                        : nearbyNote(false, false)}
                    </p>
                    {originBoardSecs.map((sec) => (
                      <section key={sec.key}>
                        <SectionHeading section={sec} routeById={routeById} />
                        <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
                          {sec.items.map((i) => (
                            <li key={i.stopId}>
                              <StopRowButton
                                item={i}
                                stop={stopById.get(i.stopId)}
                                routeById={routeById}
                                showRoutes={multi}
                                note={[distNote(i.stopId), walkNote(i.stopId)].filter(Boolean).join(' · ')}
                                onPick={pick}
                              />
                            </li>
                          ))}
                        </ul>
                      </section>
                    ))}
                  </>
                )
              ) : originAlight.length === 0 ? (
                <p className="card px-4 py-3 text-sm text-ink-500">None of the selected routes goes near here from your stop.</p>
              ) : (
                <>
                  <p className="text-xs text-ink-500 dark:text-ink-400">
                    {originNear.within
                      ? `Stops you can reach within ${nearRadiusText}, closest first (straight-line distance).`
                      : nearbyNote(false, false)}
                  </p>
                  <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
                    {originAlight.map((i) => (
                      <li key={i.stopId}>
                        <StopRowButton
                          item={i}
                          stop={stopById.get(i.stopId)}
                          routeById={routeById}
                          showRoutes={multi}
                          note={distNote(i.stopId)}
                          detail={directionOf(i.stopId)}
                          onPick={pick}
                        />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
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
