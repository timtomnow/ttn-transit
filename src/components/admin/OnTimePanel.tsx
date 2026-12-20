import { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { RouteInfo, StopInfo } from '@/data/types';
import { RouteChip } from '@/components/ui/RouteChip';
import { BarList, ChartCard, ColumnChart, Tile } from './charts';
import { useSavedTrips } from '@/db/repo';
import { fetchOntime, ontimeWatch, type OntimeResult } from '@/lib/supabase/admin';
import { formatAvgDelay, formatTripStart, groupCounts, pct, sumCounts, tripOutcomes, tripOutcomesByRoute } from '@/lib/ontime/metrics';
import { bucketsBetween } from '@/lib/usage/metrics';
import { shortStopName } from '@/lib/trip';
import { addDaysYmd, formatYmd } from '@/lib/time';

type Range = 7 | 30 | 90 | 'all';
const RANGES: { value: Range; label: string }[] = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
  { value: 'all', label: 'All' },
];
const compact = (d: string) => d.replace(/-/g, '');
const dashed = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
const pctText = (v: number | null) => (v === null ? '–' : `${v}%`);

/**
 * /admin → On-time (Phase 13): pick the watched routes, then how often their
 * buses leave timed stops on time (3 min early to 5 min late), by route, day,
 * stop and hour, the worst trips, and what happened to every scheduled trip
 * (ran, cancelled, no bus assigned, unknown).
 */
export function OnTimePanel({
  client,
  today,
  routes,
  stopById,
}: {
  client: SupabaseClient;
  /** Local day, YYYY-MM-DD. */
  today: string;
  routes: readonly RouteInfo[];
  stopById: ReadonlyMap<string, StopInfo>;
}) {
  const [range, setRange] = useState<Range>(30);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [watch, setWatch] = useState<string[] | null>(null);
  const [data, setData] = useState<OntimeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const trips = useSavedTrips();
  const routeById = useMemo(() => new Map(routes.map((r) => [r.id, r])), [routes]);

  // Results end yesterday: today is scored tomorrow morning.
  const to = dashed(addDaysYmd(compact(today), -1));
  const from = range === 'all' ? null : dashed(addDaysYmd(compact(today), -range));

  useEffect(() => {
    ontimeWatch(client).then(setWatch, (e: unknown) => setError(String(e instanceof Error ? e.message : e)));
  }, [client]);
  useEffect(() => {
    let cancelled = false;
    setData(null);
    fetchOntime(client, from, to, routeId).then(
      (d) => !cancelled && setData(d),
      (e: unknown) => !cancelled && setError(String(e instanceof Error ? e.message : e)),
    );
    return () => {
      cancelled = true;
    };
  }, [client, from, to, routeId]);

  const toggle = async (id: string, on: boolean) => {
    setBusy(true);
    try {
      setWatch(await ontimeWatch(client, id, on));
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };
  const myRoutes = [...new Set((trips ?? []).flatMap((t) => t.legs.flatMap((l) => l.routeIds)))];
  const watchMine = async () => {
    for (const id of myRoutes) if (!watch?.includes(id)) await toggle(id, true);
  };

  const chip = (id: string) => {
    const r = routeById.get(id);
    return r ? (
      <span className="inline-flex items-center gap-2">
        <RouteChip route={r} size="sm" /> <span className="truncate">{r.long}</span>
      </span>
    ) : (
      id
    );
  };

  const total = data ? sumCounts(data.byRouteDay) : null;
  const days = data && from ? bucketsBetween(from, to, 'day') : data ? [...new Set(data.byRouteDay.map((r) => r.day))].sort() : [];
  const perDay = data ? groupCounts(data.byRouteDay, (r) => r.day) : new Map();
  const perRoute = data ? groupCounts(data.byRouteDay, (r) => r.routeId) : new Map();
  const perStop = data ? groupCounts(data.byStop, (r) => `${r.routeId}|${r.stopId}`) : new Map();
  const cov = data?.coverage ?? [];
  const outcomes = tripOutcomes(cov);
  const outcomesByRoute = [...tripOutcomesByRoute(cov)].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  const ofScheduled = (n: number) => (outcomes.scheduled ? pctText(pct(n, outcomes.scheduled)) : n.toLocaleString());

  return (
    <div className="space-y-5">
      <ChartCard
        title="Watched routes"
        note="Buses on these routes are recorded once a minute. Results appear the morning after."
      >
        {watch === null ? (
          <p className="text-sm text-ink-500">Loading…</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {routes.map((r) => {
                const on = watch.includes(r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    disabled={busy}
                    aria-pressed={on}
                    onClick={() => void toggle(r.id, !on)}
                    className={`chip ${on ? 'chip-active' : ''}`}
                    title={r.long}
                  >
                    {r.short}
                  </button>
                );
              })}
            </div>
            {myRoutes.some((id) => !watch.includes(id)) && (
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => void watchMine()}>
                Watch my trips’ routes
              </button>
            )}
          </>
        )}
      </ChartCard>

      <div className="flex flex-wrap items-center gap-2">
        {RANGES.map((r) => (
          <button
            key={r.label}
            className={`chip px-3 py-1.5 text-sm ${range === r.value ? 'chip-active' : ''}`}
            aria-pressed={range === r.value}
            onClick={() => setRange(r.value)}
          >
            {r.label}
          </button>
        ))}
        <select
          className="input ml-auto w-auto py-1.5"
          value={routeId ?? ''}
          onChange={(e) => setRouteId(e.target.value || null)}
          aria-label="Route"
        >
          <option value="">All watched routes</option>
          {(watch ?? []).map((id) => (
            <option key={id} value={id}>
              {routeById.get(id)?.short ?? id} {routeById.get(id)?.long ?? ''}
            </option>
          ))}
        </select>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">Couldn’t load on-time data: {error}</p>}
      {!data && !error && <p className="text-sm text-ink-500">Loading…</p>}

      {data && total && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="On time" value={pctText(pct(total.onTime, total.n))} hint="3 min early to 5 min late" />
            <Tile label="Late" value={pctText(pct(total.late, total.n))} hint="more than 5 min late" />
            <Tile label="Early" value={pctText(pct(total.early, total.n))} hint="more than 3 min early" />
            <Tile label="Average" value={formatAvgDelay(total.sumDelay, total.n)} hint={`${total.n.toLocaleString()} timed-stop checks`} />
          </div>
          <ChartCard
            title="What happened to scheduled trips"
            note="Ran: a bus was measured on it. No bus assigned: it was due but no bus ever reported on it, and it wasn’t cancelled (maybe cancelled without notice, or its bus wasn’t signed in). Unknown: none of these (e.g. recording was down)."
          >
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Tile label="Ran" value={ofScheduled(outcomes.ran)} hint={`${outcomes.ran.toLocaleString()} trips`} />
              <Tile label="Cancelled" value={ofScheduled(outcomes.canceled)} hint={`${outcomes.canceled.toLocaleString()} trips`} />
              <Tile label="No bus assigned" value={ofScheduled(outcomes.unassigned)} hint={`${outcomes.unassigned.toLocaleString()} trips`} />
              <Tile
                label="Unknown"
                value={outcomes.scheduled ? ofScheduled(outcomes.unknown) : '–'}
                hint={outcomes.scheduled ? `of ${outcomes.scheduled.toLocaleString()} scheduled` : 'Not enough data yet.'}
              />
            </div>
            {outcomesByRoute.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm tabular-nums">
                  <thead className="text-left text-xs text-ink-500 dark:text-ink-400">
                    <tr>
                      <th className="py-1 pr-2 font-medium">Route</th>
                      <th className="px-2 py-1 text-right font-medium">Scheduled</th>
                      <th className="px-2 py-1 text-right font-medium">Ran</th>
                      <th className="px-2 py-1 text-right font-medium">Cancelled</th>
                      <th className="px-2 py-1 text-right font-medium">No bus</th>
                      <th className="py-1 pl-2 text-right font-medium">Unknown</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100 dark:divide-ink-800">
                    {outcomesByRoute.map(([id, o]) => (
                      <tr key={id}>
                        <td className="py-1.5 pr-2">
                          {routeById.get(id) ? <RouteChip route={routeById.get(id)!} size="sm" /> : id}
                        </td>
                        <td className="px-2 py-1.5 text-right">{o.scheduled ? o.scheduled.toLocaleString() : '–'}</td>
                        <td className="px-2 py-1.5 text-right">{o.ran.toLocaleString()}</td>
                        <td className="px-2 py-1.5 text-right">{o.canceled.toLocaleString()}</td>
                        <td className="px-2 py-1.5 text-right">{o.unassigned.toLocaleString()}</td>
                        <td className="py-1.5 pl-2 text-right">{o.scheduled ? o.unknown.toLocaleString() : '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ChartCard>

          <ChartCard title="On time, by day" note="Share of timed-stop checks within 3 min early to 5 min late.">
            <ColumnChart
              points={days.map((d) => {
                const c = perDay.get(d);
                return { key: d, value: c ? (pct(c.onTime, c.n) ?? 0) : 0 };
              })}
              formatKey={(d) => formatYmd(compact(d), { weekday: 'short', month: 'short', day: 'numeric' })}
              formatValue={(v) => `${v}%`}
              max={100}
              summary="Hover or tap a day."
              empty="No results yet. Watch a route; results appear the morning after."
            />
          </ChartCard>

          <div className="grid gap-5 md:grid-cols-2">
            <ChartCard title="By route" note="On-time share; worst first.">
              <BarList
                items={[...perRoute]
                  .map(([key, c]) => ({ key, value: pct(c.onTime, c.n) ?? 0 }))
                  .sort((a, b) => a.value - b.value)}
                label={chip}
                formatValue={(v) => `${v}%`}
                note={(k) => `of ${perRoute.get(k)?.n ?? 0}`}
                max={100}
              />
            </ChartCard>
            <ChartCard title="By timed stop" note="On-time share; worst first.">
              <BarList
                items={[...perStop]
                  .map(([key, c]) => ({ key, value: pct(c.onTime, c.n) ?? 0 }))
                  .sort((a, b) => a.value - b.value)
                  .slice(0, 12)}
                label={(k) => {
                  const [r, s] = k.split('|');
                  return (
                    <span className="inline-flex items-center gap-2">
                      {routeById.get(r) && <RouteChip route={routeById.get(r)!} size="sm" />}
                      <span className="truncate">{shortStopName(stopById.get(s)?.name ?? s)}</span>
                    </span>
                  );
                }}
                formatValue={(v) => `${v}%`}
                note={(k) => `of ${perStop.get(k)?.n ?? 0}`}
                max={100}
              />
            </ChartCard>
          </div>

          <ChartCard title="By hour of day" note="On-time share by scheduled hour (BC time).">
            <ColumnChart
              points={Array.from({ length: 24 }, (_, h) => {
                const c = data.byHour.find((x) => x.hour === h);
                return { key: String(h), value: c ? (pct(c.onTime, c.n) ?? 0) : 0 };
              })}
              formatKey={(k) => `${Number(k) % 12 || 12} ${Number(k) < 12 ? 'am' : 'pm'}`}
              formatValue={(v) => `${v}%`}
              max={100}
              summary="Hover or tap an hour."
            />
          </ChartCard>

          <ChartCard title="Least reliable trips" note="Most often early or late at timed stops, across the range.">
            {data.worstTrips.length === 0 ? (
              <p className="text-sm text-ink-500 dark:text-ink-400">No results yet.</p>
            ) : (
              <ul className="divide-y divide-ink-100 text-sm dark:divide-ink-800">
                {data.worstTrips.map((t) => (
                  <li key={`${t.routeId}|${t.directionId}|${t.tripStart}`} className="flex items-center gap-3 py-2">
                    {routeById.get(t.routeId) && <RouteChip route={routeById.get(t.routeId)!} size="sm" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {formatTripStart(t.tripStart)} to {t.headsign}
                      </span>
                      <span className="text-xs text-ink-500 dark:text-ink-400">
                        {pctText(pct(t.n - t.late - t.early, t.n))} on time · avg {formatAvgDelay(t.avgDelay * t.n, t.n)} · worst{' '}
                        {formatAvgDelay(t.maxDelay, 1)} · {t.days} day{t.days === 1 ? '' : 's'}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </ChartCard>

          <ChartCard title="Most often missed trips" note="Trips cancelled or with no bus assigned most often, across the range.">
            {!data.missedTrips?.length ? (
              <p className="text-sm text-ink-500 dark:text-ink-400">None in this range.</p>
            ) : (
              <ul className="divide-y divide-ink-100 text-sm dark:divide-ink-800">
                {data.missedTrips.map((t) => (
                  <li key={`${t.routeId}|${t.directionId}|${t.tripStart}`} className="flex items-center gap-3 py-2">
                    {routeById.get(t.routeId) && <RouteChip route={routeById.get(t.routeId)!} size="sm" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {formatTripStart(t.tripStart)} to {t.headsign || '(unknown)'}
                      </span>
                      <span className="text-xs text-ink-500 dark:text-ink-400">
                        {t.canceled} cancelled · {t.unassigned} no bus assigned
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </ChartCard>

          <p className="text-xs text-ink-500 dark:text-ink-400">
            Measured from live bus positions read once a minute, so each time is accurate to about ±1 minute. Times are
            when the bus left each timed stop (arrival at the last stop). Cancellations and trips with no bus are checked
            every 5 minutes.
          </p>
        </>
      )}
    </div>
  );
}
