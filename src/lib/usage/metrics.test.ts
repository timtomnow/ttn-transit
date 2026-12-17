import { describe, expect, it } from 'vitest';
import { bucketOf, bucketsBetween, headline, seriesOf, splitBy, topRoutes, type UsageRow } from './metrics';

const row = (day: string, event: UsageRow['event'], count: number, extra: Partial<UsageRow> = {}): UsageRow => ({
  day,
  event,
  count,
  routeId: '',
  platform: 'ios',
  standalone: true,
  appVersion: '0.1.0',
  ...extra,
});

describe('buckets', () => {
  it('groups days into Monday weeks and months', () => {
    expect(bucketOf('2026-12-16', 'day')).toBe('2026-12-16');
    expect(bucketOf('2026-12-16', 'week')).toBe('2026-12-14'); // Wednesday → Monday
    expect(bucketOf('2026-12-14', 'week')).toBe('2026-12-14');
    expect(bucketOf('2026-12-20', 'week')).toBe('2026-12-14'); // Sunday
    expect(bucketOf('2026-12-16', 'month')).toBe('2026-12-01');
  });

  it('lists every bucket in a range, across a year end', () => {
    expect(bucketsBetween('2026-12-30', '2027-01-02', 'day')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(bucketsBetween('2026-11-15', '2027-01-10', 'month')).toEqual(['2026-11-01', '2026-12-01', '2027-01-01']);
    expect(bucketsBetween('2026-12-16', '2026-12-29', 'week')).toEqual(['2026-12-14', '2026-12-21', '2026-12-28']);
  });
});

describe('series and splits', () => {
  const rows = [
    row('2026-12-14', 'active_day', 3),
    row('2026-12-16', 'active_day', 5, { platform: 'android', standalone: false }),
    row('2026-12-16', 'app_open', 12),
    row('2026-12-16', 'route_viewed', 4, { routeId: '5-NAN' }),
    row('2026-12-16', 'route_viewed', 9, { routeId: '40-NAN' }),
    row('2026-12-17', 'route_viewed', 1, { routeId: '5-NAN' }),
    row('2026-12-16', 'wizard_started', 4),
    row('2026-12-16', 'wizard_completed', 3),
  ];

  it('fills empty days with zero', () => {
    expect(seriesOf(rows, 'active_day', 'day', '2026-12-14', '2026-12-17').map((p) => p.value)).toEqual([3, 0, 5, 0]);
    expect(seriesOf(rows, 'active_day', 'week', '2026-12-14', '2026-12-17')).toEqual([{ bucket: '2026-12-14', value: 8 }]);
  });

  it('ranks routes and splits by platform', () => {
    expect(topRoutes(rows, 'route_viewed')).toEqual([
      { key: '40-NAN', value: 9 },
      { key: '5-NAN', value: 5 },
    ]);
    expect(splitBy(rows, ['active_day'], (r) => r.platform)).toEqual([
      { key: 'android', value: 5 },
      { key: 'ios', value: 3 },
    ]);
  });

  it('computes the headline numbers', () => {
    const h = headline(rows);
    expect(h.avgDailyUsers).toBe(4);
    expect(h.opensPerActiveDay).toBe(1.5);
    expect(h.wizardRate).toBe(0.75);
    expect(headline([]).avgDailyUsers).toBeNull();
  });
});
