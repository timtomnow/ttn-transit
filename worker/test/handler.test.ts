import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createHandler, parseOrigins, type FeedSource, type JsonCache } from '../src/handler';
import type { RtAllResponse, RtFeedName } from '../../src/data/realtimeTypes';

const FILES: Record<RtFeedName, string> = {
  vehicles: 'vehicleupdates',
  tripUpdates: 'tripupdates',
  alerts: 'alerts',
};

function fixtureSource(opts: { fail?: boolean } = {}): FeedSource & { calls: number } {
  const src = {
    calls: 0,
    async fetch(feed: RtFeedName) {
      src.calls++;
      if (opts.fail) throw new Error('upstream down');
      return new Uint8Array(fs.readFileSync(`sample-files/GTFS/${FILES[feed]}.pb`));
    },
  };
  return src;
}

/** Map-backed cache with manual expiry, to test fresh vs stale behaviour. */
function memoryCache() {
  const store = new Map<string, { json: string; exp: number }>();
  let now = 0;
  const cache: JsonCache & { advance(sec: number): void } = {
    async get(key) {
      const e = store.get(key);
      return e && e.exp > now ? e.json : undefined;
    },
    async put(key, json, ttl) {
      store.set(key, { json, exp: now + ttl });
    },
    advance(sec) {
      now += sec;
    },
  };
  return cache;
}

const cfg = { allowedOrigins: ['https://example.github.io'], cacheSeconds: 15, staleSeconds: 600 };
const req = (path: string, init: RequestInit & { origin?: string } = {}) =>
  new Request(`https://rt.example${path}`, {
    ...init,
    headers: init.origin ? { Origin: init.origin } : undefined,
  });

describe('realtime handler', () => {
  it('serves /rt/all with all three feeds and CORS for allowed origins', async () => {
    const handle = createHandler(fixtureSource(), memoryCache(), cfg);
    const res = await handle(req('/rt/all', { origin: 'https://example.github.io' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://example.github.io');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=7');
    const body = (await res.json()) as RtAllResponse;
    expect(body.vehicles.length).toBe(41);
    expect(body.tripUpdates.length).toBeGreaterThan(50);
    expect(body.alerts.length).toBeGreaterThan(5);
    expect(body.meta.vehicles).toMatchObject({ feedTs: expect.any(Number), fetchedAt: expect.any(Number) });
  });

  it('serves single feeds and health', async () => {
    const handle = createHandler(fixtureSource(), memoryCache(), cfg);
    const alerts = (await (await handle(req('/rt/alerts'))).json()) as { alerts: unknown[]; v: number };
    expect(alerts.v).toBe(1);
    expect(alerts.alerts.length).toBeGreaterThan(5);
    expect(await (await handle(req('/health'))).json()).toMatchObject({ ok: true });
    expect((await handle(req('/nope'))).status).toBe(404);
    expect((await handle(req('/rt/all', { method: 'POST' }))).status).toBe(405);
  });

  it('rejects other origins and answers preflight', async () => {
    const handle = createHandler(fixtureSource(), memoryCache(), cfg);
    const bad = await handle(req('/rt/all', { origin: 'https://evil.example' }));
    expect(bad.status).toBe(403);
    expect(bad.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const pre = await handle(req('/rt/all', { method: 'OPTIONS', origin: 'https://example.github.io' }));
    expect(pre.status).toBe(204);
    expect(pre.headers.get('Access-Control-Allow-Methods')).toContain('GET');
  });

  it('reuses the cached decode within cacheSeconds', async () => {
    const src = fixtureSource();
    const cache = memoryCache();
    const handle = createHandler(src, cache, cfg);
    await handle(req('/rt/vehicles'));
    await handle(req('/rt/vehicles'));
    expect(src.calls).toBe(1);
    cache.advance(16);
    await handle(req('/rt/vehicles'));
    expect(src.calls).toBe(2);
  });

  it('serves the last good copy, marked stale, when upstream fails', async () => {
    const cache = memoryCache();
    await createHandler(fixtureSource(), cache, cfg)(req('/rt/vehicles'));
    cache.advance(60); // fresh copy expired, stale copy still held
    const res = await createHandler(fixtureSource({ fail: true }), cache, cfg)(req('/rt/vehicles'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ stale: true });
    cache.advance(600); // stale copy gone too
    const gone = await createHandler(fixtureSource({ fail: true }), cache, cfg)(req('/rt/vehicles'));
    expect(gone.status).toBe(502);
  });

  it('filters /rt/all by ?routes=', async () => {
    const handle = createHandler(fixtureSource(), memoryCache(), cfg);
    const all = (await (await handle(req('/rt/all'))).json()) as RtAllResponse;
    const some = (await (await handle(req('/rt/all?routes=30-NAN,70-NAN'))).json()) as RtAllResponse;
    expect(some.vehicles.length).toBeLessThan(all.vehicles.length);
    // Buses on those routes, plus any reporting no trip at all (drawn as "*").
    expect(some.vehicles.every((v) => v.routeId === '30-NAN' || v.routeId === '70-NAN' || (!v.routeId && !v.tripId))).toBe(true);
    expect(some.vehicles.filter((v) => !v.routeId && !v.tripId).length).toBe(all.vehicles.filter((v) => !v.routeId && !v.tripId).length);
    expect(some.tripUpdates.every((t) => t.routeId === '30-NAN' || t.routeId === '70-NAN')).toBe(true);
    // keeps the route 30 stop closure and the 70 detour, drops e.g. route 9-only alerts
    expect(some.alerts.some((a) => a.header === 'STOP CLOSURE')).toBe(true);
    expect(some.alerts.some((a) => a.header === 'DETOUR')).toBe(true);
    expect(some.alerts.length).toBeLessThan(all.alerts.length);
    expect(JSON.stringify(some).length).toBeLessThan(JSON.stringify(all).length / 3);
  });

  it('parses the origin allow-list', () => {
    expect(parseOrigins(' https://a.io/, http://localhost:5175 ,')).toEqual(['https://a.io', 'http://localhost:5175']);
  });
});
