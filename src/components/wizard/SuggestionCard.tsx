import { useMemo, useState } from 'react';
import { Check, Footprints, Info, Pencil } from 'lucide-react';
import type { LatLon } from '@/data/placeTypes';
import type { RouteFile, RouteInfo, StopInfo } from '@/data/types';
import { TransitMap } from '@/components/map';
import { RouteChip } from '@/components/ui/RouteChip';
import { boundsOf, legSegments, tripPins } from '@/lib/map';
import { shortHeadsign } from '@/lib/realtime';
import { formatClock } from '@/lib/format';
import { alightChoices, boardChoices, legFiles, type Picked, type Suggestion } from '@/lib/suggest';
import { connectingRoutes, formatDistance, walkMinutes } from '@/lib/trip';

const minutes = (ms: number) => Math.round(ms / 60_000);
const stopRef = (stopId: string) => ({ kind: 'stop' as const, stopId });
type Leg = Picked['legs'][number];

/**
 * One suggested way from A to B: the first bus → arrival (timed from the
 * bus; the walk to it is its own line), then each walk and bus. Tap to tick
 * it; you can tick several and each is saved as its own trip. A ticked card
 * shows its ride on a map, every route that makes each ride ("20 or 20A"),
 * and "Change stops" to get on or off somewhere else along the same buses.
 */
export function SuggestionCard({
  s,
  picked,
  files,
  from,
  to,
  routeById,
  stopById,
  onToggle,
  onToggleRoute,
  onChangeStop,
}: {
  s: Suggestion;
  /** This card's pick (ticked), with any changed stops or routes. */
  picked?: Picked;
  files: readonly RouteFile[];
  from: readonly LatLon[];
  to: readonly LatLon[];
  routeById: ReadonlyMap<string, RouteInfo>;
  stopById: ReadonlyMap<string, StopInfo>;
  onToggle: () => void;
  onToggleRoute: (leg: number, routeId: string) => void;
  onChangeStop: (end: 'board' | 'alight', stopId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const stopName = (id: string) => stopById.get(id)?.name ?? id;
  const buses = s.legs.length;
  const first = s.legs[0];
  const legs: Leg[] = picked?.legs ?? s.legs.map((l) => ({ routeIds: l.routeIds, board: l.board, alight: l.alight }));
  const changed = !!picked && legs.some((l, i) => l.board !== s.legs[i]?.board || l.alight !== s.legs[i]?.alight);

  const walk = (m: number, note?: string) => (
    <li className="flex items-center gap-2 text-ink-500 dark:text-ink-400">
      <Footprints size={14} className="shrink-0" aria-hidden />
      Walk {formatDistance(m)} ({walkMinutes(m)} min){note && ` · ${note}`}
    </li>
  );

  return (
    <div className={`card overflow-hidden ${picked ? 'border-accent ring-1 ring-accent' : ''}`}>
      <button
        type="button"
        role="checkbox"
        aria-checked={!!picked}
        onClick={onToggle}
        className="block w-full space-y-2 p-4 text-left hover:bg-ink-50 dark:hover:bg-ink-800/50"
      >
        <div className="flex items-start gap-3">
          <span className="min-w-0 flex-1">
            {/* Timed from the first bus: the walk to it is shown on its own line. */}
            <span className="block font-semibold tabular-nums">
              {formatClock(first.depart)} → {formatClock(s.arrive)}
            </span>
            <span className="block text-xs text-ink-500 dark:text-ink-400">
              {minutes(s.arrive - first.depart)} min from the bus · {buses} bus{buses > 1 ? 'es' : ''}
              {s.preferred && ' · uses your route'}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {legs.map((l, i) => (
              <span key={i} className="flex items-center gap-1">
                {i > 0 && (
                  <span className="text-ink-400" aria-hidden>
                    ›
                  </span>
                )}
                {l.routeIds.map((id) => {
                  const r = routeById.get(id);
                  return r && <RouteChip key={id} route={r} size="sm" />;
                })}
              </span>
            ))}
          </span>
          <span
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 ${
              picked ? 'border-accent bg-accent text-accent-fg' : 'border-ink-300 dark:border-ink-600'
            }`}
            aria-hidden
          >
            {picked && <Check size={12} strokeWidth={3} />}
          </span>
        </div>
        <ol className="space-y-1.5 text-sm">
          {s.legs.map((l, i) => {
            const r = routeById.get(l.routeIds[0]);
            const toward = r ? shortHeadsign(l.headsign, r.long) : l.headsign;
            return (
              <li key={i} className="space-y-1.5">
                {l.walkBeforeM > 0 && <ol>{walk(l.walkBeforeM, i === 0 ? `leave by ${formatClock(s.leave)}` : undefined)}</ol>}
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

      {picked && (
        <div className="space-y-3 border-t border-ink-100 p-4 dark:border-ink-800">
          <RideMap legs={legs} files={files} routeById={routeById} stopById={stopById} />

          {changed && (
            <p className="flex items-start gap-2 text-xs text-ink-600 dark:text-ink-400">
              <Info size={14} className="mt-px shrink-0" aria-hidden />
              <span>
                Your stops: get on at <strong>{stopName(legs[0].board)}</strong>, get off at{' '}
                <strong>{stopName(legs[legs.length - 1].alight)}</strong>. The times above are for the suggested stops;
                the preview shows the buses for yours.
              </span>
            </p>
          )}

          <RouteTicks legs={legs} files={files} routeById={routeById} onToggleRoute={onToggleRoute} />

          {editing ? (
            <StopEditor
              s={s}
              legs={legs}
              files={files}
              from={from}
              to={to}
              stopById={stopById}
              onChangeStop={onChangeStop}
              onDone={() => setEditing(false)}
            />
          ) : (
            <button type="button" className="btn-ghost px-3 py-1.5 text-sm" onClick={() => setEditing(true)}>
              <Pencil size={14} aria-hidden /> Change stops
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The ride on a map: each bus's part of its route, with lettered stops (A/B, C/D…). */
function RideMap({
  legs,
  files,
  routeById,
  stopById,
}: {
  legs: readonly Leg[];
  files: readonly RouteFile[];
  routeById: ReadonlyMap<string, RouteInfo>;
  stopById: ReadonlyMap<string, StopInfo>;
}) {
  const key = legs.map((l) => `${l.routeIds.join(',')}:${l.board}:${l.alight}`).join('|');
  const tripLegs = useMemo(
    () => legs.map((l) => ({ routeIds: l.routeIds, board: stopRef(l.board), alight: stopRef(l.alight) })),
    // legs by value (rebuilt from the URL every render)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  const lines = useMemo(
    () => ({ type: 'FeatureCollection' as const, features: tripLegs.flatMap((l) => legSegments(files, l, routeById).features) }),
    [tripLegs, files, routeById],
  );
  const pins = useMemo(() => tripPins(tripLegs, stopById), [tripLegs, stopById]);
  const bounds = useMemo(() => boundsOf(lines, pins), [lines, pins]);
  return (
    <TransitMap
      className="h-48 w-full overflow-hidden rounded-xl md:h-64"
      label="Map of this ride"
      lines={lines}
      pins={pins}
      fitBounds={bounds}
      cooperativeGestures
    />
  );
}

/** Every route that makes each ride, to tick together ("whichever comes first"). */
function RouteTicks({
  legs,
  files,
  routeById,
  onToggleRoute,
}: {
  legs: readonly Leg[];
  files: readonly RouteFile[];
  routeById: ReadonlyMap<string, RouteInfo>;
  onToggleRoute: (leg: number, routeId: string) => void;
}) {
  const options = legs.map((l) => connectingRoutes(files, l.board, l.alight).sort());
  if (!options.some((o) => o.length > 1)) return null;
  return (
    <div className="space-y-2">
      {legs.map((l, i) =>
        options[i].length > 1 ? (
          <div key={i}>
            <p className="text-xs text-ink-600 dark:text-ink-400">
              {legs.length > 1 ? `Bus ${i + 1}: ` : ''}These routes all make this ride. Tick every one you’d take
              (whichever comes first):
            </p>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {options[i].map((id) => {
                const r = routeById.get(id);
                const on = l.routeIds.includes(id);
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
          </div>
        ) : null,
      )}
    </div>
  );
}

/**
 * "Change stops": get on (first bus) and get off (last bus) somewhere else
 * along the same buses and direction, nearest to your start / end first.
 */
function StopEditor({
  s,
  legs,
  files,
  from,
  to,
  stopById,
  onChangeStop,
  onDone,
}: {
  s: Suggestion;
  legs: readonly Leg[];
  files: readonly RouteFile[];
  from: readonly LatLon[];
  to: readonly LatLon[];
  stopById: ReadonlyMap<string, StopInfo>;
  onChangeStop: (end: 'board' | 'alight', stopId: string) => void;
  onDone: () => void;
}) {
  const firstLeg = legs[0];
  const lastLeg = legs[legs.length - 1];
  const firstDir = s.legs[0].directionId;
  const lastDir = s.legs[s.legs.length - 1].directionId;
  const firstRoutes = firstLeg.routeIds.join(',');
  const lastRoutes = lastLeg.routeIds.join(',');
  const boards = useMemo(
    () => boardChoices(legFiles(files, firstRoutes.split(','), firstDir), firstLeg.alight, stopById, from),
    [files, firstRoutes, firstDir, firstLeg.alight, stopById, from],
  );
  const alights = useMemo(
    () => alightChoices(legFiles(files, lastRoutes.split(','), lastDir), lastLeg.board, stopById, to),
    [files, lastRoutes, lastDir, lastLeg.board, stopById, to],
  );
  const name = (id: string) => stopById.get(id)?.name ?? id;
  const select = (
    label: string,
    value: string,
    choices: readonly { stopId: string; meters: number }[],
    end: 'start' | 'end',
    onChange: (v: string) => void,
  ) => (
    <label className="block space-y-1">
      <span className="label">{label}</span>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {!choices.some((c) => c.stopId === value) && <option value={value}>{name(value)}</option>}
        {choices.map((c) => (
          <option key={c.stopId} value={c.stopId}>
            {name(c.stopId)} · {formatDistance(c.meters)} from your {end}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="space-y-3 rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
      {select(legs.length > 1 ? 'Get on the first bus at' : 'Get on at', firstLeg.board, boards, 'start', (v) =>
        onChangeStop('board', v),
      )}
      {select(legs.length > 1 ? 'Get off the last bus at' : 'Get off at', lastLeg.alight, alights, 'end', (v) =>
        onChangeStop('alight', v),
      )}
      <p className="text-xs text-ink-500 dark:text-ink-400">
        Only stops these buses serve in this direction are listed, nearest first.
      </p>
      <button type="button" className="btn-secondary w-full" onClick={onDone}>
        Done
      </button>
    </div>
  );
}
