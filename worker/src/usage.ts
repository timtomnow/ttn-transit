// POST /ev support (Phase 10B): anonymous usage counters. Runtime-agnostic
// (tested in Node). The Worker validates the batch, rate-limits per IP in
// memory only, and forwards the events to Supabase's log_events function
// WITHOUT the visitor's IP: Supabase only ever sees Cloudflare.

import type { UsageEvent } from '../../src/data/usageEvents';

/** Where valid events go. */
export type EventSink = { send(events: UsageEvent[]): Promise<void> };

/** Forwards to supabase `rpc/log_events` with the public anon/publishable key. */
export function supabaseSink(url: string, key: string, fetchFn: typeof fetch = fetch): EventSink {
  const endpoint = `${url.replace(/\/$/, '')}/rest/v1/rpc/log_events`;
  // Legacy anon keys are JWTs and go in Authorization too; new publishable
  // keys (sb_publishable_…) only in `apikey`.
  const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (!key.startsWith('sb_')) headers.Authorization = `Bearer ${key}`;
  return {
    async send(events) {
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ p_events: events }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`log_events HTTP ${res.status}`);
    },
  };
}

/**
 * Fixed-window request limit per key (the client IP), held in this isolate's
 * memory only and never logged or stored. Best effort: each Cloudflare
 * isolate has its own window.
 */
export class RateLimiter {
  private hits = new Map<string, { n: number; until: number }>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  allow(key: string): boolean {
    const t = this.now();
    if (this.hits.size > 10_000) {
      for (const [k, v] of this.hits) if (v.until <= t) this.hits.delete(k);
    }
    const cur = this.hits.get(key);
    if (!cur || cur.until <= t) {
      this.hits.set(key, { n: 1, until: t + this.windowMs });
      return true;
    }
    cur.n++;
    return cur.n <= this.max;
  }
}

/** Largest accepted request body (20 events are well under 3 KB). */
export const MAX_EV_BYTES = 8 * 1024;
