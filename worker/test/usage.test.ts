import { describe, expect, it } from 'vitest';
import { createHandler, type FeedSource, type JsonCache } from '../src/handler';
import { RateLimiter, supabaseSink, type EventSink } from '../src/usage';
import type { UsageEvent } from '../../src/data/usageEvents';

const noFeeds: FeedSource = {
  fetch: async () => {
    throw new Error('not used');
  },
};
const noCache: JsonCache = { get: async () => undefined, put: async () => {} };
const ORIGIN = 'https://example.github.io';
const ev: UsageEvent = { e: 'app_open', d: '2026-12-17', h: 9, p: 'ios', s: true, v: '0.1.0', a: false, n: 1 };

function setup(opts: { fail?: boolean; limit?: number } = {}) {
  const sent: UsageEvent[][] = [];
  const sink: EventSink = {
    async send(events) {
      if (opts.fail) throw new Error('down');
      sent.push(events);
    },
  };
  const handle = createHandler(noFeeds, noCache, {
    allowedOrigins: [ORIGIN],
    cacheSeconds: 15,
    staleSeconds: 600,
    events: { sink, limiter: new RateLimiter(opts.limit ?? 100, 60_000) },
  });
  const post = (body: unknown, headers: Record<string, string> = { Origin: ORIGIN }) =>
    handle(
      new Request('https://rt.example/ev', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'CF-Connecting-IP': '203.0.113.9', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    );
  return { sent, post, handle };
}

describe('POST /ev', () => {
  it('forwards valid events, without anything identifying', async () => {
    const { sent, post } = setup();
    const res = await post({ v: 1, events: [ev, { ...ev, e: 'route_viewed', r: '5-NAN' }] });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual([ev, { ...ev, e: 'route_viewed', r: '5-NAN' }]);
    expect(JSON.stringify(sent)).not.toContain('203.0.113.9');
  });

  it('drops invalid events and anything riding along', async () => {
    const { sent, post } = setup();
    await post({
      v: 1,
      events: [
        { ...ev, uid: 'abc' },
        { ...ev, e: 'stop_viewed' },
        { ...ev, r: '5-NAN' },
        { ...ev, e: 'route_viewed' },
        ev,
      ],
    });
    expect(sent[0]).toEqual([ev]);
  });

  it('rejects malformed batches, other origins and other methods', async () => {
    const { sent, post, handle } = setup();
    expect((await post('not json')).status).toBe(400);
    expect((await post({ v: 2, events: [ev] })).status).toBe(400);
    expect((await post({ v: 1, events: Array(21).fill(ev) })).status).toBe(400);
    expect((await post({ v: 1, events: [ev] }, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await post({ v: 1, events: [ev] }, {})).status).toBe(403);
    expect((await post('x'.repeat(9000))).status).toBe(413);
    expect((await handle(new Request('https://rt.example/ev', { headers: { Origin: ORIGIN } }))).status).toBe(405);
    expect(sent).toHaveLength(0);
  });

  it('rate-limits per IP and reports a store outage so the app retries', async () => {
    const limited = setup({ limit: 2 });
    const body = { v: 1, events: [ev] };
    expect((await limited.post(body)).status).toBe(204);
    expect((await limited.post(body)).status).toBe(204);
    expect((await limited.post(body)).status).toBe(429);
    expect((await limited.post(body, { Origin: ORIGIN, 'CF-Connecting-IP': '198.51.100.1' })).status).toBe(204);
    expect((await setup({ fail: true }).post(body)).status).toBe(502);
  });

  it('allows POST in CORS preflight', async () => {
    const { handle } = setup();
    const res = await handle(new Request('https://rt.example/ev', { method: 'OPTIONS', headers: { Origin: ORIGIN } }));
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST');
  });
});

describe('RateLimiter', () => {
  it('opens a new window after the old one ends', () => {
    let t = 0;
    const rl = new RateLimiter(1, 1000, () => t);
    expect(rl.allow('a')).toBe(true);
    expect(rl.allow('a')).toBe(false);
    t = 1000;
    expect(rl.allow('a')).toBe(true);
  });
});

describe('supabaseSink', () => {
  it('calls log_events with the key, and Authorization only for legacy JWT keys', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    await supabaseSink('https://p.supabase.co/', 'sb_publishable_x', fake).send([ev]);
    await supabaseSink('https://p.supabase.co', 'eyJhbGc.legacy', fake).send([ev]);
    expect(calls[0].url).toBe('https://p.supabase.co/rest/v1/rpc/log_events');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ p_events: [ev] });
    const h0 = calls[0].init.headers as Record<string, string>;
    const h1 = calls[1].init.headers as Record<string, string>;
    expect(h0.apikey).toBe('sb_publishable_x');
    expect(h0.Authorization).toBeUndefined();
    expect(h1.Authorization).toBe('Bearer eyJhbGc.legacy');
  });

  it('throws on an error status', async () => {
    const fake = (async () => new Response(null, { status: 500 })) as unknown as typeof fetch;
    await expect(supabaseSink('https://p.supabase.co', 'k', fake).send([ev])).rejects.toThrow();
  });
});
