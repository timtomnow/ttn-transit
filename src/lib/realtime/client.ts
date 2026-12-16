import {
  RT_SCHEMA_VERSION,
  type RtAlertsResponse,
  type RtAllResponse,
  type RtFeedMeta,
  type RtVehiclesResponse,
} from '@/data/realtimeTypes';

/**
 * Which feeds to fetch:
 * - 'all': vehicles + trip updates + alerts (/rt/all?routes=…), for arrival times.
 * - 'positions': vehicles + alerts only (/rt/vehicles + /rt/alerts), for
 *   overviews like the route list. Skips trip updates, the bulk of the
 *   payload (~2–5 KB gzipped instead of ~36 KB for every route).
 */
export type RtFeedSet = 'all' | 'positions';

/** Worker base URL from the build env (no trailing slash), or undefined if not configured. */
export function realtimeBaseUrl(): string | undefined {
  const raw = import.meta.env.VITE_RT_BASE_URL?.trim();
  return raw ? raw.replace(/\/+$/, '') : undefined;
}

/** `/rt/all?routes=…` with sorted route ids, so identical sets share a browser cache entry. */
export function realtimeUrl(base: string, routeIds?: readonly string[]): string {
  const ids = [...new Set(routeIds ?? [])].sort();
  return `${base}/rt/all${ids.length ? `?routes=${ids.map(encodeURIComponent).join(',')}` : ''}`;
}

async function getJson<T extends { v: number }>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Live data unavailable (HTTP ${res.status})`);
  const body = (await res.json()) as T;
  if (body.v !== RT_SCHEMA_VERSION) {
    throw new Error(`Live data format v${body.v} doesn't match this app (v${RT_SCHEMA_VERSION}).`);
  }
  return body;
}

const metaOf = (r: RtFeedMeta): RtFeedMeta => ({
  feedTs: r.feedTs,
  fetchedAt: r.fetchedAt,
  ...(r.stale ? { stale: true } : {}),
  ...(r.mock ? { mock: true } : {}),
});

/**
 * Shape separate /rt/vehicles and /rt/alerts results like /rt/all, so the rest
 * of the app handles both the same way. Trip updates are marked "not
 * requested" (an error entry, which the freshness check ignores). Throws only
 * if both failed. `routeIds` trims vehicles client-side.
 */
export function combinePositions(
  vehicles: RtVehiclesResponse | Error,
  alerts: RtAlertsResponse | Error,
  routeIds?: readonly string[],
): RtAllResponse {
  if (vehicles instanceof Error && alerts instanceof Error) throw vehicles;
  const keep = routeIds?.length ? new Set(routeIds) : null;
  return {
    v: RT_SCHEMA_VERSION,
    vehicles:
      vehicles instanceof Error ? [] : vehicles.vehicles.filter((v) => !keep || (v.routeId && keep.has(v.routeId))),
    tripUpdates: [],
    alerts: alerts instanceof Error ? [] : alerts.alerts,
    meta: {
      vehicles: vehicles instanceof Error ? { error: vehicles.message } : metaOf(vehicles),
      tripUpdates: { error: 'not requested' },
      alerts: alerts instanceof Error ? { error: alerts.message } : metaOf(alerts),
    },
  };
}

export async function fetchRealtime(
  base: string,
  routeIds?: readonly string[],
  signal?: AbortSignal,
  feeds: RtFeedSet = 'all',
): Promise<RtAllResponse> {
  if (feeds === 'positions') {
    const [v, a] = await Promise.allSettled([
      getJson<RtVehiclesResponse>(`${base}/rt/vehicles`, signal),
      getJson<RtAlertsResponse>(`${base}/rt/alerts`, signal),
    ]);
    const err = (r: PromiseRejectedResult) => (r.reason instanceof Error ? r.reason : new Error(String(r.reason)));
    return combinePositions(
      v.status === 'fulfilled' ? v.value : err(v),
      a.status === 'fulfilled' ? a.value : err(a),
      routeIds,
    );
  }
  return getJson<RtAllResponse>(realtimeUrl(base, routeIds), signal);
}
