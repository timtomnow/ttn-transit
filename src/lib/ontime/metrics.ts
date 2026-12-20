// On-time dashboard maths (Phase 13). Pure.

export type Counts = { n: number; early: number; onTime: number; late: number; sumDelay: number };

export function sumCounts(rows: readonly Counts[]): Counts {
  return rows.reduce(
    (a, r) => ({
      n: a.n + r.n,
      early: a.early + r.early,
      onTime: a.onTime + r.onTime,
      late: a.late + r.late,
      sumDelay: a.sumDelay + Number(r.sumDelay),
    }),
    { n: 0, early: 0, onTime: 0, late: 0, sumDelay: 0 },
  );
}

/** Share (0–100, rounded) or null when there's nothing measured. */
export const pct = (part: number, n: number): number | null => (n > 0 ? Math.round((part / n) * 100) : null);

/** Average delay in minutes, one decimal ('+1.2 min', '−0.5 min'). */
export function formatAvgDelay(sumDelayS: number, n: number): string {
  if (!n) return '–';
  const m = sumDelayS / n / 60;
  const r = Math.round(m * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(1)} min`;
}

/** Seconds since service-day midnight as '8:15 am' (trips can start after midnight: '12:10 am'). */
export function formatTripStart(sec: number): string {
  const h = Math.floor(sec / 3600) % 24;
  const m = Math.floor((sec % 3600) / 60);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** Group rows by a key and sum their counts. */
export function groupCounts<T extends Counts>(rows: readonly T[], key: (r: T) => string): Map<string, Counts> {
  const out = new Map<string, Counts>();
  for (const r of rows) {
    const k = key(r);
    out.set(k, sumCounts([out.get(k) ?? { n: 0, early: 0, onTime: 0, late: 0, sumDelay: 0 }, r]));
  }
  return out;
}

/** A coverage row from admin_ontime (unassigned is absent before migration 0004). */
export type CoverageIn = { routeId: string; scheduled: number | null; observed: number; canceled: number; unassigned?: number };

/**
 * What happened to scheduled trips: ran (a bus was measured on it),
 * cancelled, no bus assigned, or unknown (none of those: e.g. the collector
 * was down, or a bus was seen but not at enough timed stops). `scheduled`
 * and `unknown` only count days the schedule data covered.
 */
export type TripOutcomes = { scheduled: number; ran: number; canceled: number; unassigned: number; unknown: number };

export function tripOutcomes(rows: readonly CoverageIn[]): TripOutcomes {
  const out: TripOutcomes = { scheduled: 0, ran: 0, canceled: 0, unassigned: 0, unknown: 0 };
  for (const r of rows) {
    const unassigned = r.unassigned ?? 0;
    out.ran += r.observed;
    out.canceled += r.canceled;
    out.unassigned += unassigned;
    if (r.scheduled !== null) {
      out.scheduled += r.scheduled;
      out.unknown += Math.max(0, r.scheduled - r.observed - r.canceled - unassigned);
    }
  }
  return out;
}

/** tripOutcomes per route id. */
export function tripOutcomesByRoute(rows: readonly CoverageIn[]): Map<string, TripOutcomes> {
  const by = new Map<string, CoverageIn[]>();
  for (const r of rows) (by.get(r.routeId) ?? by.set(r.routeId, []).get(r.routeId)!).push(r);
  return new Map([...by].map(([k, v]) => [k, tripOutcomes(v)]));
}
