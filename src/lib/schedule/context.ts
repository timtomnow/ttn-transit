// Shared plumbing for the schedule engine: which data a query runs over, which
// services run on which day, and the multi-day "next N events" scan.

import type { Pattern, RouteFile, ServiceDates } from '@/data/types';
import { addDaysYmd, localParts, serviceDayStartMs, TRANSIT_TZ } from '@/lib/time';

/** Fast "does service X run on day Y" lookup. */
export type ServiceIndex = ReadonlyMap<string, ReadonlySet<string>>;

const indexCache = new WeakMap<ServiceDates, ServiceIndex>();

export function buildServiceIndex(services: ServiceDates): ServiceIndex {
  let idx = indexCache.get(services);
  if (!idx) {
    idx = new Map(Object.entries(services).map(([id, dates]) => [id, new Set(dates)]));
    indexCache.set(services, idx);
  }
  return idx;
}

/**
 * Everything a schedule query needs. `routes` holds only the route files the
 * caller has loaded. Queries ignore routes that aren't in it.
 */
export type ScheduleContext = {
  routes: ReadonlyMap<string, RouteFile>;
  services: ServiceIndex;
  timezone?: string;
};

export function makeContext(
  routeFiles: Iterable<RouteFile>,
  services: ServiceDates,
  timezone = TRANSIT_TZ,
): ScheduleContext {
  const routes = new Map<string, RouteFile>();
  for (const f of routeFiles) routes.set(f.routeId, f);
  return { routes, services: buildServiceIndex(services), timezone };
}

export const tzOf = (ctx: ScheduleContext) => ctx.timezone ?? TRANSIT_TZ;

export function runsOn(ctx: ScheduleContext, serviceId: string, ymd: string): boolean {
  return ctx.services.get(serviceId)?.has(ymd) ?? false;
}

/** Route files to search: `routeIds` if given (and loaded), else all loaded. */
export function selectRoutes(ctx: ScheduleContext, routeIds?: readonly string[]): RouteFile[] {
  if (!routeIds) return [...ctx.routes.values()];
  return routeIds.map((id) => ctx.routes.get(id)).filter((f): f is RouteFile => !!f);
}

// ───────── per-pattern helpers ─────────

const stopIndexCache = new WeakMap<Pattern, Map<string, number[]>>();

/** All positions of `stopId` in a pattern (loop routes visit a stop twice). */
export function indexesOf(pattern: Pattern, stopId: string): number[] {
  let map = stopIndexCache.get(pattern);
  if (!map) {
    map = new Map();
    pattern.stopIds.forEach((s, i) => {
      const list = map!.get(s);
      if (list) list.push(i);
      else map!.set(s, [i]);
    });
    stopIndexCache.set(pattern, map);
  }
  return map.get(stopId) ?? [];
}

/** Seconds after trip start that the bus *arrives* at stop index i. */
export const arrOffset = (p: Pattern, timing: number, i: number) => p.timings[timing].arr[i];

/** Seconds after trip start that the bus *departs* stop index i. */
export const depOffset = (p: Pattern, timing: number, i: number) =>
  (p.timings[timing].dep ?? p.timings[timing].arr)[i];

// ───────── the multi-day scan ─────────

export type Timed = { at: number };

/**
 * Collect the first `limit` events at or after `fromMs`, scanning service days
 * from yesterday (trips past midnight belong to yesterday's service day)
 * forward, up to `maxDays` ahead.
 *
 * `perDay(ymd, dayStartMs)` returns that service day's events, unsorted. The
 * scan stops once the limit is reached and nothing on a later service day could
 * come earlier (every event on day D+1 is ≥ the start of D+1).
 */
export function scanDays<T extends Timed>(
  ctx: ScheduleContext,
  fromMs: number,
  limit: number,
  perDay: (ymd: string, dayStartMs: number) => T[],
  maxDays = 7,
): T[] {
  const tz = tzOf(ctx);
  const today = localParts(fromMs, tz).ymd;
  const out: T[] = [];
  for (let d = -1; d <= maxDays; d++) {
    const ymd = addDaysYmd(today, d);
    for (const e of perDay(ymd, serviceDayStartMs(ymd, tz))) if (e.at >= fromMs) out.push(e);
    out.sort((a, b) => a.at - b.at);
    const nextStart = serviceDayStartMs(addDaysYmd(ymd, 1), tz);
    if (out.length >= limit && out[limit - 1].at < nextStart) break;
  }
  return out.slice(0, limit);
}
