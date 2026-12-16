import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDataCache, loadMeta, loadRoute, loadRoutes } from './loader';
import { DATA_SCHEMA_VERSION, type DataMeta } from './types';

const meta: Partial<DataMeta> = {
  schemaVersion: DATA_SCHEMA_VERSION,
  files: { routes: 'r1', stops: 's1', services: 'v1' },
  routeFiles: { '15A-NAN': 'abc' },
};

let calls: string[];

function stubFetch(responses: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      const key = Object.keys(responses).find((k) => url.endsWith(k));
      if (!key) return new Response('nope', { status: 404 });
      return new Response(JSON.stringify(responses[key]), { status: 200 });
    }),
  );
}

beforeEach(() => {
  calls = [];
  clearDataCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('data loader', () => {
  it('cache-busts files with hashes from meta and memoises', async () => {
    stubFetch({ 'meta.json': meta, 'routes.json?v=r1': [{ id: '1-NAN' }], '15A-NAN.json?v=abc': { routeId: '15A-NAN' } });
    expect(await loadRoutes()).toEqual([{ id: '1-NAN' }]);
    await loadRoutes();
    expect((await loadRoute('15A-NAN')).routeId).toBe('15A-NAN');
    expect(calls).toEqual(['/data/meta.json', '/data/routes.json?v=r1', '/data/route/15A-NAN.json?v=abc']);
  });

  it('rejects unknown routes and mismatched schema versions', async () => {
    stubFetch({ 'meta.json': meta });
    await expect(loadRoute('nope')).rejects.toThrow(/Unknown route/);
    clearDataCache();
    stubFetch({ 'meta.json': { ...meta, schemaVersion: 999 } });
    await expect(loadMeta()).rejects.toThrow(/doesn't match/);
  });

  it('does not memoise failures', async () => {
    stubFetch({});
    await expect(loadMeta()).rejects.toThrow(/HTTP 404/);
    stubFetch({ 'meta.json': meta });
    await expect(loadMeta()).resolves.toMatchObject({ schemaVersion: DATA_SCHEMA_VERSION });
  });
});
