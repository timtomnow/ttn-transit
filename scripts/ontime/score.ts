// Nightly on-time scorer (Phase 13). Run by GitHub Actions after
// `npm run gtfs:live`, so public/data/ holds the current timetable.
//
//   npm run ontime:score              score recent days and store the results
//   npm run ontime:score -- --dry-run score and print, store nothing
//
// Needs SUPABASE_URL (or VITE_SUPABASE_URL), SUPABASE_ANON_KEY (or
// VITE_SUPABASE_ANON_KEY) and ONTIME_TOKEN. Without them it skips quietly, so
// CI keeps working before Phase 13 is set up. It never uses the service-role key.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { DataMeta, RouteFile, ServiceDates } from '@/data/types';
import { makeContext } from '@/lib/schedule/context';
import { scoreDay, type CanceledRow, type ObsRow, type UnassignedRow } from '@/lib/ontime/score';
import { addDaysYmd, localParts } from '@/lib/time';

const DATA = path.resolve('public/data');
const dryRun = process.argv.includes('--dry-run');
const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
const token = process.env.ONTIME_TOKEN || '';

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (!key.startsWith('sb_')) headers.Authorization = `Bearer ${key}`;
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args) });
  if (!res.ok) throw new Error(`${fn}: HTTP ${res.status} ${await res.text()}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const readJson = <T>(file: string): T => JSON.parse(readFileSync(path.join(DATA, file), 'utf8')) as T;
const dashed = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

async function main() {
  if (!url || !key || !token) {
    console.log('ontime:score skipped (SUPABASE_URL / SUPABASE_ANON_KEY / ONTIME_TOKEN not set).');
    return;
  }
  const meta = readJson<DataMeta>('meta.json');
  const services = readJson<ServiceDates>('services.json');
  const files = readdirSync(path.join(DATA, 'route'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson<RouteFile>(path.join('route', f)));
  const ctx = makeContext(files, services, meta.timezone);

  const today = localParts(Date.now()).ymd;
  const recent = dashed(addDaysYmd(today, -2));
  const days = await rpc<{ day: string; scored: boolean }[]>('ontime_days', { p_token: token });
  // Unscored past days, plus the last two days again (late sightings).
  const todo = days.filter((d) => d.day < dashed(today) && (!d.scored || d.day >= recent)).map((d) => d.day);
  if (!todo.length) console.log('ontime:score: nothing to score.');

  for (const day of todo) {
    const exp = await rpc<{ obs: ObsRow[]; canceled: CanceledRow[]; unassigned?: UnassignedRow[]; watched: string[] }>('ontime_export', {
      p_token: token,
      p_day: day,
    });
    const ymd = day.replace(/-/g, '');
    const result = scoreDay(ctx, { day, ...exp, scheduleCovers: meta.feedStart <= ymd && ymd <= meta.feedEnd });
    const n = result.trips.reduce((a, t) => a + t.n, 0);
    const onTime = result.trips.reduce((a, t) => a + t.onTime, 0);
    console.log(
      `${day}: ${exp.obs.length} sightings → ${result.trips.length} trips, ${n} timed-stop checks, ` +
        `${n ? Math.round((onTime / n) * 100) : 0}% on time · ` +
        `${result.outcomes.filter((o) => o.o === 'canceled').length} cancelled, ` +
        `${result.outcomes.filter((o) => o.o === 'unassigned').length} no bus assigned`,
    );
    if (dryRun) continue;
    await rpc('ontime_store', {
      p_token: token,
      p_day: day,
      p_daily: result.daily,
      p_trips: result.trips,
      p_coverage: result.coverage,
      // Only once there's something to send, so this still runs before 0004.
      ...(result.outcomes.length ? { p_outcomes: result.outcomes } : {}),
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
