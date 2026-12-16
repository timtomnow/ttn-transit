// Request handling for the realtime proxy. Runtime-agnostic: the Cloudflare
// entry (index.ts) and the tests inject the feed source and cache.
//
// Routes (GET only):
//   /rt/all            vehicles + trip updates + alerts in one response
//   /rt/vehicles       /rt/trip-updates       /rt/alerts
//   /health

import {
  RT_SCHEMA_VERSION,
  type RtAllResponse,
  type RtFeedMeta,
  type RtFeedName,
} from '../../src/data/realtimeTypes';
import { decodeAlerts, decodeTripUpdates, decodeVehicles } from './decode';

/** Where protobuf bytes come from: BC Transit upstream, or bundled fixtures. */
export type FeedSource = {
  fetch(feed: RtFeedName): Promise<Uint8Array>;
  mock?: boolean;
};

/** Tiny cache interface: Cloudflare's Cache API in production, a Map in tests. */
export type JsonCache = {
  get(key: string): Promise<string | undefined>;
  put(key: string, json: string, ttlSec: number): Promise<void>;
};

export type HandlerConfig = {
  allowedOrigins: string[];
  /** How long a decoded feed is reused (edge cache), seconds. */
  cacheSeconds: number;
  /** How long the last good copy is kept for upstream outages, seconds. */
  staleSeconds: number;
  now?: () => number;
};

export const UPSTREAM: Record<RtFeedName, string> = {
  vehicles: 'https://bct.tmix.se/gtfs-realtime/vehicleupdates.pb?operatorIds=41',
  tripUpdates: 'https://bct.tmix.se/gtfs-realtime/tripupdates.pb?operatorIds=41',
  alerts: 'https://bct.tmix.se/gtfs-realtime/alerts.pb?operatorIds=41',
};

const DECODERS: Record<RtFeedName, (b: Uint8Array) => { feedTs?: number } & Record<string, unknown>> = {
  vehicles: decodeVehicles,
  tripUpdates: decodeTripUpdates,
  alerts: decodeAlerts,
};

type FeedPayload = RtFeedMeta & Record<string, unknown>;

/**
 * Decoded feed, edge-cached for `cacheSeconds`. On upstream failure, serve the
 * last good copy (kept for `staleSeconds`) marked `stale: true`.
 */
async function getFeed(
  feed: RtFeedName,
  source: FeedSource,
  cache: JsonCache,
  cfg: HandlerConfig,
): Promise<FeedPayload> {
  // Mock and live data never share cache entries (local dev persists the cache
  // between `worker:mock` and `worker:dev` runs).
  const ns = source.mock ? 'mock' : 'live';
  const freshKey = `rt:${ns}:${feed}:fresh`;
  const staleKey = `rt:${ns}:${feed}:last`;
  const hit = await cache.get(freshKey);
  if (hit) return JSON.parse(hit) as FeedPayload;

  try {
    const bytes = await source.fetch(feed);
    const decoded = DECODERS[feed](bytes);
    const payload: FeedPayload = {
      ...decoded,
      fetchedAt: (cfg.now ?? Date.now)(),
      ...(source.mock ? { mock: true } : {}),
    };
    const json = JSON.stringify(payload);
    await Promise.all([
      cache.put(freshKey, json, cfg.cacheSeconds),
      cache.put(staleKey, json, cfg.staleSeconds),
    ]);
    return payload;
  } catch (err) {
    const last = await cache.get(staleKey);
    if (last) return { ...(JSON.parse(last) as FeedPayload), stale: true };
    throw err;
  }
}

function corsHeaders(req: Request, cfg: HandlerConfig): Record<string, string> {
  const origin = req.headers.get('Origin');
  if (!origin || !cfg.allowedOrigins.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body: unknown, status: number, req: Request, cfg: HandlerConfig, maxAge = 0): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': maxAge > 0 ? `public, max-age=${maxAge}` : 'no-store',
      ...corsHeaders(req, cfg),
    },
  });
}

const ROUTES: Record<string, RtFeedName> = {
  '/rt/vehicles': 'vehicles',
  '/rt/trip-updates': 'tripUpdates',
  '/rt/alerts': 'alerts',
};

export function createHandler(source: FeedSource, cache: JsonCache, cfg: HandlerConfig) {
  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(req, cfg) });
    }
    if (req.method !== 'GET') return json({ error: 'Method not allowed' }, 405, req, cfg);

    // Browsers on other sites get no CORS header (so they can't read the
    // response), but we also refuse outright to save upstream fetches.
    const origin = req.headers.get('Origin');
    if (origin && !cfg.allowedOrigins.includes(origin)) {
      return json({ error: 'Origin not allowed' }, 403, req, cfg);
    }

    if (url.pathname === '/health') {
      return json({ ok: true, v: RT_SCHEMA_VERSION, mock: !!source.mock }, 200, req, cfg);
    }

    const browserMaxAge = Math.max(1, Math.floor(cfg.cacheSeconds / 2));

    const single = ROUTES[url.pathname];
    if (single) {
      try {
        const payload = await getFeed(single, source, cache, cfg);
        return json({ v: RT_SCHEMA_VERSION, ...payload }, 200, req, cfg, browserMaxAge);
      } catch (err) {
        return json({ error: `Upstream ${single} unavailable`, detail: String(err) }, 502, req, cfg);
      }
    }

    if (url.pathname === '/rt/all') {
      const feeds: RtFeedName[] = ['vehicles', 'tripUpdates', 'alerts'];
      const results = await Promise.allSettled(feeds.map((f) => getFeed(f, source, cache, cfg)));
      if (results.every((r) => r.status === 'rejected')) {
        return json({ error: 'All upstream feeds unavailable' }, 502, req, cfg);
      }
      const body: RtAllResponse = {
        v: RT_SCHEMA_VERSION,
        vehicles: [],
        tripUpdates: [],
        alerts: [],
        meta: {} as RtAllResponse['meta'],
      };
      results.forEach((r, i) => {
        const feed = feeds[i];
        if (r.status === 'rejected') {
          body.meta[feed] = { error: String(r.reason) };
          return;
        }
        const { feedTs, fetchedAt, stale, mock, ...data } = r.value;
        body.meta[feed] = { feedTs, fetchedAt, ...(stale ? { stale } : {}), ...(mock ? { mock } : {}) };
        Object.assign(body, data);
      });
      return json(filterByRoutes(body, url.searchParams.get('routes')), 200, req, cfg, browserMaxAge);
    }

    return json({ error: 'Not found' }, 404, req, cfg);
  };
}

/**
 * `?routes=5-NAN,15-NAN` trims the response to what a trip/route view needs
 * (a full /rt/all is ~36 KB gzipped, mostly trip updates). Vehicles and trip
 * updates are kept if on a listed route. Alerts are kept if they name a listed
 * route, or name no route at all (stop-, trip- or system-wide alerts, which the
 * app filters precisely).
 */
export function filterByRoutes(body: RtAllResponse, routesParam: string | null): RtAllResponse {
  const routes = new Set((routesParam ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  if (!routes.size) return body;
  const onRoute = (r?: string) => !!r && routes.has(r);
  return {
    ...body,
    vehicles: body.vehicles.filter((v) => onRoute(v.routeId)),
    tripUpdates: body.tripUpdates.filter((t) => onRoute(t.routeId)),
    alerts: body.alerts.filter(
      (a) => a.entities.length === 0 || a.entities.some((e) => onRoute(e.routeId) || !e.routeId),
    ),
  };
}

export function parseOrigins(csv: string | undefined): string[] {
  return (csv ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
}
