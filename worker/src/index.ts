// Cloudflare Worker entry: realtime proxy for BC Transit's Nanaimo GTFS-RT feeds.
// The feeds send no CORS headers, so the app (on GitHub Pages) can't read them
// directly. This Worker fetches, decodes protobuf → JSON, and edge-caches.

import { createHandler, parseOrigins, UPSTREAM, type FeedSource, type JsonCache } from './handler';
import { RateLimiter, supabaseSink } from './usage';
import { collectOnce, supabaseOntimeSink } from './ontime';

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
  /**
   * Phase 13 on-time collector: the shared token that lets the cron write
   * sightings (its SHA-256 is in Supabase's ontime_secret). A real secret:
   * `wrangler secret put ONTIME_TOKEN`. Unset = the cron does nothing.
   */
  ONTIME_TOKEN?: string;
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
    // Phase 13: once a minute (wrangler.toml [triggers]), record bus sightings.
    async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
      if (!env.ONTIME_TOKEN || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return;
      const sink = supabaseOntimeSink(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, env.ONTIME_TOKEN);
      ctx.waitUntil(
        collectOnce(source, sink, new Date(event.scheduledTime).getUTCMinutes(), event.scheduledTime).then(() => undefined),
      );
    },
  } satisfies ExportedHandler<Env>;
}

export default workerFor(upstreamSource);
