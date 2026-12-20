// Small building blocks shared by the wizard steps.

import { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { RouteInfo, StopInfo } from '@/data/types';
import { RouteChip } from '@/components/ui/RouteChip';
import { shortHeadsign } from '@/lib/realtime';
import { WIZARD_STEPS, foldBetweenTimepoints, type BoardSection, type StopItem, type WizardStep } from '@/lib/trip';

const STEP_LABEL: Record<WizardStep, string> = { routes: 'Routes', stops: 'Stops', when: 'When', preview: 'Preview' };

/**
 * 1 Routes · 2 Stops · 3 When · 4 Preview (or another wizard's `steps` and
 * `labels`). Finished steps can be revisited.
 */
export function StepBar<S extends string = WizardStep>({
  step,
  done,
  onGo,
  steps = WIZARD_STEPS as unknown as readonly S[],
  labels = STEP_LABEL as unknown as Record<S, string>,
}: {
  step: S;
  done: Record<S, boolean>;
  onGo: (s: S) => void;
  steps?: readonly S[];
  labels?: Record<S, string>;
}) {
  const current = steps.indexOf(step);
  return (
    <ol className="mb-5 grid grid-cols-4 gap-1.5" aria-label="Steps">
      {steps.map((s, i) => {
        // You can jump to any step whose earlier steps are all complete.
        const reachable = steps.slice(0, i).every((p) => done[p]);
        const active = i === current;
        // A tick only for steps you've been through (not ones that are merely valid by default).
        const ticked = i < current && done[s];
        return (
          <li key={s}>
            <button
              type="button"
              disabled={!reachable}
              onClick={() => onGo(s)}
              aria-current={active ? 'step' : undefined}
              className="flex w-full flex-col items-start gap-1 text-left disabled:opacity-40"
            >
              <span className={`h-1 w-full rounded-full ${i <= current ? 'bg-accent' : 'bg-ink-200 dark:bg-ink-800'}`} />
              <span className={`flex items-center gap-1 text-xs ${active ? 'font-semibold' : 'text-ink-500 dark:text-ink-400'}`}>
                {ticked && <Check size={12} />}
                {i + 1} {labels[s]}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** 'To Downtown' for a two-way route's section, else the route's name (one-way and loop routes). */
export function sectionLabel(s: Pick<BoardSection, 'headsign' | 'twoWay'>, route?: RouteInfo): string {
  if (!s.twoWay) return route?.long ?? s.headsign;
  const h = route ? shortHeadsign(s.headsign, route.long) : s.headsign;
  return h.charAt(0).toUpperCase() + h.slice(1);
}

/** A stop list's heading: route chip + which way it goes. */
export function SectionHeading({ section, routeById }: { section: BoardSection; routeById: ReadonlyMap<string, RouteInfo> }) {
  const r = routeById.get(section.routeId);
  return (
    <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
      {r && <RouteChip route={r} size="sm" />}
      <span className="truncate">{sectionLabel(section, r)}</span>
    </h3>
  );
}

/** One tappable stop: name, sign number, route badges (when more than one route is in play), ride time. */
export function StopRowButton({
  item,
  stop,
  routeById,
  showRoutes,
  selected,
  note,
  detail,
  onPick,
}: {
  item: StopItem;
  stop?: StopInfo;
  routeById: ReadonlyMap<string, RouteInfo>;
  showRoutes: boolean;
  selected?: boolean;
  /** Shown on the right instead of the ride time, e.g. "250 m · 3 min walk". */
  note?: string;
  /** Extra text under the name, e.g. which way the bus goes from here (search results). */
  detail?: string;
  onPick: (stopId: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onPick(item.stopId)}
      aria-pressed={selected}
      className={`flex w-full items-center gap-3 px-4 text-left hover:bg-ink-50 dark:hover:bg-ink-800/50 ${
        item.timepoint ? 'py-3' : 'py-2'
      } ${selected ? 'bg-accent/10' : ''}`}
    >
      <span className="min-w-0 flex-1">
        <span className={`block truncate ${item.timepoint ? 'font-semibold' : 'text-sm text-ink-700 dark:text-ink-300'}`}>
          {stop?.name ?? item.stopId}
        </span>
        <span className="flex flex-wrap items-center gap-1 pt-0.5 text-xs text-ink-500 dark:text-ink-400">
          #{stop?.code ?? item.stopId}
          {item.timepoint && <span>· timed stop</span>}
          {detail && <span>· {detail}</span>}
          {showRoutes &&
            item.routeIds.map((id) => {
              const r = routeById.get(id);
              return r && <RouteChip key={id} route={r} size="sm" />;
            })}
        </span>
      </span>
      {note && <span className="shrink-0 text-right text-xs tabular-nums text-ink-500 dark:text-ink-400">{note}</span>}
      {!note && item.rideSec !== undefined && (
        <span className="shrink-0 text-sm tabular-nums text-ink-500 dark:text-ink-400">{Math.max(1, Math.round(item.rideSec / 60))} min</span>
      )}
      {selected && <Check size={18} className="shrink-0 text-accent" />}
    </button>
  );
}

/** A stop list with untimed stops folded between timed ones ("6 more stops"). */
export function FoldedStopList({
  items,
  stopById,
  routeById,
  showRoutes,
  selectedId,
  onPick,
}: {
  items: readonly StopItem[];
  stopById: ReadonlyMap<string, StopInfo>;
  routeById: ReadonlyMap<string, RouteInfo>;
  showRoutes: boolean;
  selectedId?: string;
  onPick: (stopId: string) => void;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const row = (it: StopItem) => (
    <li key={it.stopId}>
      <StopRowButton
        item={it}
        stop={stopById.get(it.stopId)}
        routeById={routeById}
        showRoutes={showRoutes}
        selected={it.stopId === selectedId}
        onPick={onPick}
      />
    </li>
  );
  return (
    <ul className="divide-y divide-ink-100 dark:divide-ink-800">
      {foldBetweenTimepoints(items).map((r) => {
        if (r.kind === 'stop') return row(r.item);
        // Keep a fold open if it holds the selected stop.
        const expanded = open.has(r.key) || r.items.some((i) => i.stopId === selectedId);
        if (expanded) return r.items.map(row);
        return (
          <li key={r.key}>
            <button
              type="button"
              onClick={() => setOpen((s) => new Set(s).add(r.key))}
              className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-accent hover:bg-ink-50 dark:hover:bg-ink-800/50"
            >
              <ChevronDown size={14} />
              {r.items.length} more stops
            </button>
          </li>
        );
      })}
    </ul>
  );
}
