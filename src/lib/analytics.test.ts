import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/schema';
import { updateSettings } from '@/db/repo';
import { updateUsageState, usageQueueSize } from '@/db/usage';
import { local } from '@/test/sampleData';
import type { UsageBatch } from '@/data/usageEvents';
import { configureAnalyticsForTests, flushUsage, noteAppOpen, track, trackRoutes } from './analytics';

let sent: UsageBatch[];
let status: number;
let nav: { userAgent: string; onLine: boolean; globalPrivacyControl?: boolean; doNotTrack?: string };
let now: number;

beforeEach(async () => {
  await Promise.all([db.settings.clear(), db.usageQueue.clear(), db.usageState.clear()]);
  sent = [];
  status = 204;
  now = local('2026-12-16T08:00');
  nav = { userAgent: 'Mozilla/5.0 (Linux; Android 15)', onLine: true };
  configureAnalyticsForTests({
    allowed: true,
    base: 'https://rt.example',
    appVersion: '0.1.0',
    now: () => now,
    nav: () => nav,
    standalone: () => true,
    fetch: (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string));
      return new Response(null, { status });
    }) as unknown as typeof fetch,
  });
});

const allEvents = () => sent.flatMap((b) => b.events);

describe('analytics client', () => {
  it('counts an open with the once-per-period events, merged, then sends', async () => {
    await noteAppOpen('guest');
    await noteAppOpen('guest');
    await flushUsage();
    const names = allEvents().map((e) => `${e.e}×${e.n}`);
    expect(names.sort()).toEqual(
      ['active_day×1', 'active_month×1', 'active_week×1', 'app_open×2', 'first_open×1', 'mode_guest×1'].sort(),
    );
    expect(await usageQueueSize()).toBe(0);
  });

  it('sends nothing that could identify a person or a stop', async () => {
    await noteAppOpen('account');
    await track('route_viewed', { routeId: '5-NAN' });
    await track('route_viewed', { routeId: '110517' }); // a stop id: refused
    await trackRoutes('trip_route_viewed', ['5-NAN', '15-NAN', '5-NAN']);
    await flushUsage();
    for (const ev of allEvents()) {
      expect(Object.keys(ev).sort()).toEqual(
        (ev.r ? ['a', 'd', 'e', 'h', 'n', 'p', 'r', 's', 'v'] : ['a', 'd', 'e', 'h', 'n', 'p', 's', 'v']).sort(),
      );
    }
    const routes = allEvents().filter((e) => e.r).map((e) => `${e.e}:${e.r}`).sort();
    expect(routes).toEqual(['route_viewed:5-NAN', 'trip_route_viewed:15-NAN', 'trip_route_viewed:5-NAN']);
    expect(JSON.stringify(sent)).not.toMatch(/110517|[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  it('marks counts from the admin’s device', async () => {
    await updateUsageState({ adminDevice: true });
    await track('wizard_started');
    await flushUsage();
    expect(allEvents()[0]).toMatchObject({ e: 'wizard_started', a: true });
  });

  it('counts nothing when switched off, or when the browser opts out', async () => {
    await updateSettings({ shareUsage: false });
    await noteAppOpen('guest');
    expect(await usageQueueSize()).toBe(0);
    await updateSettings({ shareUsage: true });
    nav.globalPrivacyControl = true;
    await noteAppOpen('guest');
    expect(await usageQueueSize()).toBe(0);
    nav = { ...nav, globalPrivacyControl: false, doNotTrack: '1' };
    await track('trip_created');
    await flushUsage();
    expect(await usageQueueSize()).toBe(0);
    expect(sent).toEqual([]);
  });

  it('never counts in a dev build', async () => {
    configureAnalyticsForTests({ allowed: false });
    await noteAppOpen('guest');
    await flushUsage();
    expect(await usageQueueSize()).toBe(0);
    expect(sent).toEqual([]);
  });

  it('keeps the queue offline or on a server error, and retries later', async () => {
    await track('trip_created');
    nav.onLine = false;
    await flushUsage();
    expect(sent).toEqual([]);
    nav.onLine = true;
    status = 502;
    await flushUsage();
    expect(await usageQueueSize()).toBe(1);
    status = 204;
    await flushUsage();
    expect(await usageQueueSize()).toBe(0);
  });

  it('sends in batches of 20 and drops week-old counts unsent', async () => {
    now = local('2026-12-01T08:00');
    await track('trip_viewed');
    now = local('2026-12-16T08:00');
    for (let h = 0; h < 25; h++) {
      now = local(`2026-12-16T${String(h % 24).padStart(2, '0')}:00`) + (h >= 24 ? 60_000 : 0);
      await track(h >= 24 ? 'trip_edited' : 'trip_created');
    }
    await flushUsage();
    expect(sent.map((b) => b.events.length)).toEqual([20, 5]);
    expect(allEvents().some((e) => e.d === '2026-12-01')).toBe(false);
  });
});
