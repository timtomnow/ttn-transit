import { describe, expect, it } from 'vitest';
import { formatAge, formatClock, formatDelay, formatEta } from './format';
import { local } from '@/test/sampleData';

describe('formatting', () => {
  it('formats Nanaimo clock times (permanent PDT)', () => {
    expect(formatClock(local('2026-12-16T08:05'))).toBe('8:05 am');
    expect(formatClock(local('2026-12-16T12:30'))).toBe('12:30 pm');
    expect(formatClock(local('2026-12-17T00:03'))).toBe('12:03 am');
    expect(formatClock(Date.parse('2026-12-16T16:20:30Z'))).toBe('9:20 am'); // UTC−7
  });

  it('formats ETAs, delays and ages', () => {
    const now = local('2026-12-16T08:00');
    expect(formatEta(now + 20_000, now)).toBe('Now');
    expect(formatEta(now + 4 * 60_000, now)).toBe('4 min');
    expect(formatEta(now + 75 * 60_000, now)).toBe('9:15 am');
    expect(formatDelay(30)).toBe('On time');
    expect(formatDelay(150)).toBe('3 min late');
    expect(formatDelay(-90)).toBe('2 min early');
    expect(formatAge(12)).toBe('12 s ago');
    expect(formatAge(180)).toBe('3 min ago');
  });
});
