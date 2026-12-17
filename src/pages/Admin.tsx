import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { BackLink } from '@/components/ui/BackLink';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageHeader } from '@/components/ui/PageHeader';
import { RouteChip } from '@/components/ui/RouteChip';
import { BarList, ChartCard, ColumnChart, Tile } from '@/components/admin/charts';
import { useRoutes, useStops } from '@/data/hooks';
import { OnTimePanel } from '@/components/admin/OnTimePanel';
import { fetchAccountStats, fetchAdminUsage, type AccountStats, type AdminUsage } from '@/lib/supabase/admin';
import { usagePeriods } from '@/lib/usage/events';
import { ACTIVE_EVENT, headline, seriesOf, splitBy, topRoutes, type Grain } from '@/lib/usage/metrics';
import { addDaysYmd, formatYmd } from '@/lib/time';

type Range = 7 | 30 | 90 | 'all';
const RANGES: { value: Range; label: string }[] = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
  { value: 'all', label: 'All' },
];
const GRAINS: { value: Grain; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
];
const DEFAULT_GRAIN: Record<string, Grain> = { 7: 'day', 30: 'day', 90: 'week', all: 'month' };

const compact = (d: string) => d.replace(/-/g, '');
const dashed = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
const shortDay = (d: string) => formatYmd(compact(d), { month: 'short', day: 'numeric' });
const fmtBucket = (grain: Grain) => (d: string) =>
  grain === 'month'
    ? formatYmd(compact(d), { month: 'short', year: 'numeric' })
    : grain === 'week'
      ? `Week of ${shortDay(d)}`
      : formatYmd(compact(d), { weekday: 'short', month: 'short', day: 'numeric' });
const pct = (r: number | null) => (r === null ? '–' : `${Math.round(r * 100)}%`);
const dec = (r: number | null) => (r === null ? '–' : r.toFixed(1));

/**
 * /admin: anonymous usage counters and account totals. Admins only (the
 * database refuses everyone else too). No emails, ids or trips: just counts.
 */
export function Admin() {
  const { status, profile, client } = useAuth();
  const [range, setRange] = useState<Range>(30);
  const [grain, setGrain] = useState<Grain>('day');
  const [includeAdmin, setIncludeAdmin] = useState(false);
  const [usage, setUsage] = useState<AdminUsage | null>(null);
  const [accounts, setAccounts] = useState<AccountStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data: routes } = useRoutes();
  const { data: stops } = useStops();
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'ontime' ? 'ontime' : 'usage';

  const today = usagePeriods(Date.now()).day;
  const from = range === 'all' ? null : dashed(addDaysYmd(compact(today), -(range - 1)));
  const isAdmin = profile?.isAdmin === true;

  useEffect(() => {
    if (!client || !isAdmin) return;
    let cancelled = false;
    setError(null);
    Promise.all([fetchAdminUsage(client, from, today, includeAdmin), fetchAccountStats(client, includeAdmin)])
      .then(([u, a]) => {
        if (cancelled) return;
        setUsage(u);
        setAccounts(a);
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [client, isAdmin, from, today, includeAdmin]);

  const rows = useMemo(() => usage?.rows ?? [], [usage]);
  const start = from ?? rows[0]?.day ?? today;
  const h = useMemo(() => headline(rows), [rows]);
  const series = (event: Parameters<typeof seriesOf>[1]) =>
    seriesOf(rows, event, grain, start, today).map((p) => ({ key: p.bucket, value: p.value }));
  const routeLabel = (id: string) => {
    const r = routes?.find((x) => x.id === id);
    return r ? (
      <span className="inline-flex items-center gap-2">
        <RouteChip route={r} size="sm" /> <span className="truncate">{r.long}</span>
      </span>
    ) : (
      id
    );
  };

  if (status === 'loading' || (status === 'signedIn' && profile === undefined)) {
    return <p className="text-sm text-ink-500">Checking your account…</p>;
  }
  if (!isAdmin) {
    return <EmptyState icon={ShieldAlert} title="Admins only" description="This page is for the app’s owner." />;
  }

  const pickRange = (r: Range) => {
    setRange(r);
    setGrain(DEFAULT_GRAIN[String(r)]);
  };
  const newAccounts = accounts
    ? seriesOf(
        accounts.newByDay.map((d) => ({
          day: d.day,
          event: 'first_open' as const,
          count: d.count,
          routeId: '',
          platform: 'other' as const,
          standalone: false,
          appVersion: '0.0.0',
        })),
        'first_open',
        grain,
        start,
        today,
      ).map((p) => ({ key: p.bucket, value: p.value }))
    : [];

  return (
    <div className="space-y-5">
      <div>
        <BackLink fallback="/settings" label="Settings" />
        <PageHeader
          title="Admin"
          subtitle={
            tab === 'usage'
              ? 'Anonymous counts only: no emails, ids, stops or trips.'
              : 'How often watched routes run on time. About buses, never people.'
          }
        />
        <div className="grid w-64 grid-cols-2 gap-1 rounded-xl bg-ink-100 p-1 dark:bg-ink-900" role="tablist" aria-label="Section">
          {(
            [
              ['usage', 'Usage'],
              ['ontime', 'On-time'],
            ] as const
          ).map(([t, label]) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setParams(t === 'usage' ? {} : { tab: t }, { replace: true })}
              className={`rounded-lg px-3 py-1.5 text-sm ${tab === t ? 'bg-white font-semibold shadow-sm dark:bg-ink-800' : 'text-ink-500 dark:text-ink-400'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'ontime' && client && (
        <OnTimePanel client={client} today={today} routes={routes ?? []} stopById={stopById} />
      )}
      {tab === 'usage' && (
        <>

      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {RANGES.map((r) => (
            <button
              key={r.label}
              className={`chip px-3 py-1.5 text-sm ${range === r.value ? 'chip-active' : ''}`}
              aria-pressed={range === r.value}
              onClick={() => pickRange(r.value)}
            >
              {r.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {GRAINS.map((g) => (
            <button
              key={g.value}
              className={`chip px-3 py-1.5 text-sm ${grain === g.value ? 'chip-active' : ''}`}
              aria-pressed={grain === g.value}
              onClick={() => setGrain(g.value)}
            >
              {g.label}
            </button>
          ))}
          <label className="ml-auto flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent"
              checked={includeAdmin}
              onChange={(e) => setIncludeAdmin(e.target.checked)}
            />
            Include my testing
          </label>
        </div>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">Couldn’t load the numbers: {error}</p>}
      {!usage && !error && <p className="text-sm text-ink-500">Loading…</p>}

      {usage && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="New installs" value={h.installs.toLocaleString()} hint="first open on a device" />
            <Tile label="Avg daily users" value={dec(h.avgDailyUsers)} hint="devices, on active days" />
            <Tile label="Opens per user-day" value={dec(h.opensPerActiveDay)} />
            <Tile label="Trips created" value={h.tripsCreated.toLocaleString()} hint={`${h.tripsDeleted} deleted`} />
          </div>

          <ChartCard
            title={`Active devices per ${grain}`}
            note="Each device counts once per period. Clearing site data or a new phone counts as a new device."
          >
            <ColumnChart points={series(ACTIVE_EVENT[grain])} formatKey={fmtBucket(grain)} />
          </ChartCard>

          <ChartCard title="New installs" note="First time Nansit opened on a device.">
            <ColumnChart points={series('first_open')} formatKey={fmtBucket(grain)} />
          </ChartCard>

          <ChartCard title="App opens" note="Cold starts, and returns after 30+ minutes away.">
            <ColumnChart points={series('app_open')} formatKey={fmtBucket(grain)} />
          </ChartCard>

          <ChartCard title="Trips created">
            <ColumnChart points={series('trip_created')} formatKey={fmtBucket(grain)} />
          </ChartCard>

          <div className="grid gap-5 md:grid-cols-2">
            <ChartCard title="Top routes viewed" note="Route pages opened in Explore.">
              <BarList items={topRoutes(rows, 'route_viewed')} label={routeLabel} />
            </ChartCard>
            <ChartCard title="Top routes in trips" note="Routes of saved trips, each time a trip is opened.">
              <BarList items={topRoutes(rows, 'trip_route_viewed')} label={routeLabel} />
            </ChartCard>

            <ChartCard title="Create-trip wizard" note={`Completion rate: ${pct(h.wizardRate)}`}>
              <BarList
                items={[
                  { key: 'Started', value: h.wizardStarted },
                  { key: 'Saved a trip', value: h.wizardCompleted },
                ]}
              />
            </ChartCard>
            <ChartCard title="Guest vs account" note="Device-days in each mode.">
              <BarList
                percent
                items={[
                  { key: 'Guest', value: h.guestDays },
                  { key: 'Logged in', value: h.accountDays },
                ]}
              />
            </ChartCard>

            <ChartCard title="Installed app vs browser" note="Share of daily users.">
              <BarList
                percent
                items={splitBy(rows, ['active_day'], (r) => (r.standalone ? 'Installed app' : 'Browser tab'))}
              />
            </ChartCard>
            <ChartCard title="Platforms" note="Share of daily users.">
              <BarList
                percent
                items={splitBy(rows, ['active_day'], (r) => r.platform)}
                label={(k) => ({ ios: 'iPhone / iPad', android: 'Android', desktop: 'Computer', other: 'Other' })[k] ?? k}
              />
            </ChartCard>

            <ChartCard title="Map vs line view" note="Switches to each view on a trip.">
              <BarList
                items={splitBy(rows, ['view_map', 'view_linear'], (r) => (r.event === 'view_map' ? 'Map' : 'Line'))}
              />
            </ChartCard>
            <ChartCard title="App versions" note="App opens per version.">
              <BarList percent items={splitBy(rows, ['app_open'], (r) => `v${r.appVersion}`, 8)} />
            </ChartCard>
          </div>

          <ChartCard title="When people open Nansit" note="App opens by hour of day (BC time), whole range.">
            <ColumnChart
              points={Array.from({ length: 24 }, (_, hour) => ({
                key: String(hour),
                value: usage.opensByHour.find((x) => x.hour === hour)?.count ?? 0,
              }))}
              formatKey={(k) => `${Number(k) % 12 || 12} ${Number(k) < 12 ? 'am' : 'pm'}`}
            />
          </ChartCard>
        </>
      )}

      {accounts && (
        <>
          <h2 className="label pt-2">Accounts</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Accounts" value={accounts.accounts.toLocaleString()} hint="all time" />
            <Tile label="Synced in last 30 days" value={accounts.syncedLast30Days.toLocaleString()} />
            <Tile
              label="Email updates opt-in"
              value={accounts.emailOptIn.toLocaleString()}
              hint={accounts.accounts ? `${pct(accounts.emailOptIn / accounts.accounts)} of accounts` : undefined}
            />
            <Tile
              label="Synced trips"
              value={accounts.savedTrips.toLocaleString()}
              hint={`across ${accounts.accountsWithTrips} account${accounts.accountsWithTrips === 1 ? '' : 's'}`}
            />
          </div>
          <ChartCard title="New accounts">
            <ColumnChart points={newAccounts} formatKey={fmtBucket(grain)} />
          </ChartCard>
          <ChartCard title="Terms version accepted">
            <BarList items={Object.entries(accounts.termsVersions).map(([key, value]) => ({ key, value }))} />
          </ChartCard>
        </>
      )}
        </>
      )}
    </div>
  );
}
