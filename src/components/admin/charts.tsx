import { useState, type ReactNode } from 'react';

/** A headline number. */
export function Tile({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="card p-3">
      <p className="text-xs text-ink-500 dark:text-ink-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-ink-500 dark:text-ink-400">{hint}</p>}
    </div>
  );
}

export function ChartCard({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="card space-y-3 p-4">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {note && <p className="text-xs text-ink-500 dark:text-ink-400">{note}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * Single-series column chart (one colour: the accent). Hover or tap a column
 * to read its value; the top gridline is labelled with the maximum.
 */
export function ColumnChart({
  points,
  formatKey,
  empty = 'No data in this range.',
}: {
  points: { key: string; value: number }[];
  formatKey: (key: string) => string;
  empty?: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(0, ...points.map((p) => p.value));
  if (!points.length || max === 0) return <p className="text-sm text-ink-500 dark:text-ink-400">{empty}</p>;
  const shown = active !== null ? points[active] : null;
  const total = points.reduce((s, p) => s + p.value, 0);

  return (
    <div>
      <p className="mb-2 h-5 text-sm tabular-nums text-ink-600 dark:text-ink-300" aria-live="polite">
        {shown ? (
          <>
            <span className="text-ink-500 dark:text-ink-400">{formatKey(shown.key)}:</span>{' '}
            <strong className="text-ink-900 dark:text-ink-50">{shown.value.toLocaleString()}</strong>
          </>
        ) : (
          <>
            <span className="text-ink-500 dark:text-ink-400">Total:</span>{' '}
            <strong className="text-ink-900 dark:text-ink-50">{total.toLocaleString()}</strong>
          </>
        )}
      </p>
      <div className="relative">
        <span className="absolute -top-2 right-0 bg-white pl-1 text-[10px] tabular-nums text-ink-500 dark:text-ink-400 dark:bg-ink-900">
          {max.toLocaleString()}
        </span>
        <div
          className="flex h-32 items-end border-b border-t border-dashed border-ink-200 border-b-ink-300 dark:border-ink-800 dark:border-b-ink-700"
          onMouseLeave={() => setActive(null)}
          role="img"
          aria-label={points.map((p) => `${formatKey(p.key)}: ${p.value}`).join(', ')}
        >
          {points.map((p, i) => (
            <button
              key={p.key}
              type="button"
              tabIndex={-1}
              className="flex h-full min-w-0 flex-1 items-end px-px"
              onMouseEnter={() => setActive(i)}
              onClick={() => setActive(active === i ? null : i)}
              aria-hidden
            >
              <span
                className={`block w-full rounded-t ${active === i ? 'bg-accent' : 'bg-accent/75'}`}
                style={{ height: p.value ? `max(2px, ${(p.value / max) * 100}%)` : 0 }}
              />
            </button>
          ))}
        </div>
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-ink-500 dark:text-ink-400">
        <span>{formatKey(points[0].key)}</span>
        {points.length > 1 && <span>{formatKey(points[points.length - 1].key)}</span>}
      </div>
    </div>
  );
}

/** Ranked horizontal bars with the value written out (no colour needed to read it). */
export function BarList({
  items,
  label = (k) => k,
  empty = 'No data in this range.',
  percent = false,
}: {
  items: { key: string; value: number }[];
  label?: (key: string) => ReactNode;
  empty?: string;
  /** Also show each item's share of the total. */
  percent?: boolean;
}) {
  const max = Math.max(0, ...items.map((i) => i.value));
  const total = items.reduce((s, i) => s + i.value, 0);
  if (!items.length || max === 0) return <p className="text-sm text-ink-500 dark:text-ink-400">{empty}</p>;
  return (
    <ul className="space-y-2">
      {items.map((i) => (
        <li key={i.key} className="text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate">{label(i.key)}</span>
            <span className="shrink-0 tabular-nums text-ink-600 dark:text-ink-300">
              {i.value.toLocaleString()}
              {percent && total > 0 && (
                <span className="ml-1 text-xs text-ink-500 dark:text-ink-400">({Math.round((i.value / total) * 100)}%)</span>
              )}
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-ink-100 dark:bg-ink-800">
            <div className="h-full rounded-full bg-accent" style={{ width: `${(i.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
