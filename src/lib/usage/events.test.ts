import { describe, expect, it } from 'vitest';
import { local } from '@/test/sampleData';
import { USAGE_EVENTS, validateUsageBatch, validateUsageEvent } from '@/data/usageEvents';
import {
  browserOptsOut,
  detectPlatform,
  isStale,
  isoWeekOf,
  makeUsageEvent,
  periodEvents,
  usageKey,
  usagePeriods,
  type UsageContext,
} from './events';

const ctx: UsageContext = { platform: 'ios', standalone: true, appVersion: '0.1.0', admin: false };

describe('usage periods', () => {
  it('uses BC local time (permanent UTC−7)', () => {
    const p = usagePeriods(local('2026-12-16T23:30'));
    expect(p).toEqual({ day: '2026-12-16', hour: 23, week: '2026-W51', month: '2026-12' });
  });

  it('computes ISO weeks across year ends', () => {
    expect(isoWeekOf('20261231')).toBe('2026-W53');
    expect(isoWeekOf('20270103')).toBe('2026-W53');
    expect(isoWeekOf('20270104')).toBe('2027-W01');
    expect(isoWeekOf('20251229')).toBe('2026-W01');
  });
});

describe('makeUsageEvent', () => {
  const at = local('2026-12-16T08:15');

  it('builds a minimal event with nothing identifying', () => {
    const ev = makeUsageEvent('app_open', at, ctx);
    expect(ev).toEqual({ e: 'app_open', d: '2026-12-16', h: 8, p: 'ios', s: true, v: '0.1.0', a: false, n: 1 });
  });

  it('adds a route only to route events', () => {
    expect(makeUsageEvent('route_viewed', at, ctx, '5-NAN')?.r).toBe('5-NAN');
    expect(makeUsageEvent('app_open', at, ctx, '5-NAN')).toEqual(makeUsageEvent('app_open', at, ctx));
    expect(makeUsageEvent('route_viewed', at, ctx)).toBeNull();
  });

  it('never accepts a stop id (or anything else) as a route', () => {
    expect(makeUsageEvent('route_viewed', at, ctx, '110517')).toBeNull();
    expect(makeUsageEvent('trip_route_viewed', at, ctx, 'a@b.ca')).toBeNull();
    expect(makeUsageEvent('route_viewed', at, ctx, '5-NAN 110517')).toBeNull();
  });

  it('refuses unknown event names', () => {
    expect(makeUsageEvent('stop_viewed' as never, at, ctx)).toBeNull();
  });

  it('merges repeats in the same hour only', () => {
    const a = makeUsageEvent('app_open', at, ctx)!;
    expect(usageKey(a)).toBe(usageKey(makeUsageEvent('app_open', local('2026-12-16T08:59'), ctx)!));
    expect(usageKey(a)).not.toBe(usageKey(makeUsageEvent('app_open', local('2026-12-16T09:00'), ctx)!));
    expect(usageKey(a)).not.toBe(usageKey(makeUsageEvent('app_open', at, { ...ctx, admin: true })!));
  });
});

describe('wire validation', () => {
  const ev = { e: 'app_open', d: '2026-12-16', h: 8, p: 'ios', s: true, v: '0.1.0', a: false, n: 1 };

  it('allows only the listed fields', () => {
    expect(validateUsageEvent(ev)).toEqual(ev);
    for (const extra of ['uid', 'deviceId', 'stopId', 'ip', 'lat', 'email']) {
      expect(validateUsageEvent({ ...ev, [extra]: 'x' })).toBeNull();
    }
  });

  it('checks every field', () => {
    expect(validateUsageEvent({ ...ev, h: 24 })).toBeNull();
    expect(validateUsageEvent({ ...ev, n: 0 })).toBeNull();
    expect(validateUsageEvent({ ...ev, n: 51 })).toBeNull();
    expect(validateUsageEvent({ ...ev, p: 'windows' })).toBeNull();
    expect(validateUsageEvent({ ...ev, v: '1.0' })).toBeNull();
    expect(validateUsageEvent({ ...ev, d: '16/12/2026' })).toBeNull();
    expect(validateUsageEvent({ ...ev, s: 1 })).toBeNull();
  });

  it('bounds batch size', () => {
    expect(validateUsageBatch({ v: 1, events: [ev] })).toHaveLength(1);
    expect(validateUsageBatch({ v: 1, events: [] })).toBeNull();
    expect(validateUsageBatch({ v: 1, events: Array(21).fill(ev) })).toBeNull();
  });

  it('every event name fits the server allow-list format', () => {
    for (const e of USAGE_EVENTS) expect(e).toMatch(/^[a-z_]+$/);
  });
});

describe('periodEvents', () => {
  const t = local('2026-12-16T08:00');

  it('counts first open, day, week and month once', () => {
    const first = periodEvents(undefined, t, undefined);
    expect(first.names).toEqual(['first_open', 'active_day', 'active_week', 'active_month']);
    const state = { id: 'state' as const, ...first.patch };
    expect(periodEvents(state, local('2026-12-16T20:00'), undefined).names).toEqual([]);
    expect(periodEvents(state, local('2026-12-17T08:00'), undefined).names).toEqual(['active_day']);
    expect(periodEvents(state, local('2026-12-21T08:00'), undefined).names).toEqual(['active_day', 'active_week']);
    expect(periodEvents(state, local('2027-01-01T08:00'), undefined).names).toEqual([
      'active_day',
      'active_week',
      'active_month',
    ]);
  });

  it('counts the guest/account split once a day, once a mode is chosen', () => {
    const s = { id: 'state' as const, ...periodEvents(undefined, t, undefined).patch };
    expect(periodEvents(s, t, 'guest').names).toEqual(['mode_guest']);
    const s2 = { ...s, ...periodEvents(s, t, 'guest').patch };
    expect(periodEvents(s2, t, 'account').names).toEqual([]);
    expect(periodEvents(s2, local('2026-12-17T08:00'), 'account').names).toContain('mode_account');
  });
});

describe('device context', () => {
  it('detects only a coarse platform', () => {
    expect(detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('ios');
    expect(detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('ios');
    expect(detectPlatform('Mozilla/5.0 (Linux; Android 15; Pixel 9)')).toBe('android');
    expect(detectPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('desktop');
    expect(detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('desktop');
    expect(detectPlatform('curl/8')).toBe('other');
  });

  it('honours GPC and Do Not Track', () => {
    expect(browserOptsOut({ globalPrivacyControl: true })).toBe(true);
    expect(browserOptsOut({ doNotTrack: '1' })).toBe(true);
    expect(browserOptsOut({ doNotTrack: '0' })).toBe(false);
    expect(browserOptsOut({})).toBe(false);
  });

  it('drops events older than a week', () => {
    const ev = makeUsageEvent('app_open', local('2026-12-01T08:00'), ctx)!;
    expect(isStale(ev, local('2026-12-16T08:00'))).toBe(true);
    expect(isStale(ev, local('2026-12-05T08:00'))).toBe(false);
  });
});
