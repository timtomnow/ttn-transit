// Cloudflare Worker entry: realtime proxy for BC Transit's Nanaimo GTFS-RT feeds.
// The feeds send no CORS headers, so the app (on GitHub Pages) can't read them
// directly. This Worker fetches, decodes protobuf → JSON, and edge-caches.

import { createHandler, parseOrigins, UPSTREAM, type FeedSource, type JsonCache } from './handler';
import { RateLimiter, supabaseSink } from './usage';

export interface Env {
  ALLOWED_ORIGINS: string;
  CACHE_SECONDS?: string;
  STALE_SECONDS?: string;
  /**
   * Phase 10B usage counters. Public values (the same URL + anon/publishable
   * key the app ships), set with `wrangler secret put` so they stay out of
   * git. Unset: POST /ev accepts and drops.
   */
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
}

/** POST /ev limit per IP, per isolate: 30 batches a minute is far above real use. */
const evLimiter = new RateLimiter(30, 60_000);

const UPSTREAM_TIMEOUT_MS = 8000;

export const upstreamSource: FeedSource = {
  async fetch(feed) {
    const res = await fetch(UPSTREAM[feed], {
      headers: { 'User-Agent': 'nansit-realtime-proxy' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  },
};

/** Cloudflare Cache API, keyed on a synthetic URL. Per data centre, best effort. */
export function edgeCache(): JsonCache {
  const cache = caches.default;
  const keyUrl = (key: string) => `https://ttn-transit-rt.internal/${encodeURIComponent(key)}`;
  return {
    async get(key) {
      const hit = await cache.match(keyUrl(key));
      return hit ? hit.text() : undefined;
    },
    async put(key, json, ttlSec) {
      await cache.put(
        keyUrl(key),
        new Response(json, { headers: { 'Cache-Control': `public, max-age=${ttlSec}` } }),
      );
    },
  };
}

export function workerFor(source: FeedSource) {
  return {
    async fetch(req: Request, env: Env): Promise<Response> {
      const handle = createHandler(source, edgeCache(), {
        allowedOrigins: parseOrigins(env.ALLOWED_ORIGINS),
        cacheSeconds: Number(env.CACHE_SECONDS ?? 15),
        staleSeconds: Number(env.STALE_SECONDS ?? 600),
        events: {
          limiter: evLimiter,
          sink:
            env.SUPABASE_URL && env.SUPABASE_ANON_KEY
              ? supabaseSink(env.SUPABASE_URL, env.SUPABASE_ANON_KEY)
              : undefined,
        },
      });
      return handle(req);
    },
  } satisfies ExportedHandler<Env>;
}

export default workerFor(upstreamSource);
