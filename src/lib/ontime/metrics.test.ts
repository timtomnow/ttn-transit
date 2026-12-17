import { describe, expect, it } from 'vitest';
import { formatAvgDelay, formatTripStart, groupCounts, pct, sumCounts } from './metrics';

describe('on-time dashboard maths', () => {
  const rows = [
    { k: 'a', n: 10, early: 1, onTime: 7, late: 2, sumDelay: 1200 },
    { k: 'a', n: 10, early: 0, onTime: 9, late: 1, sumDelay: 600 },
    { k: 'b', n: 5, early: 2, onTime: 3, late: 0, sumDelay: -300 },
  ];
  it('sums and groups counts', () => {
    expect(sumCounts(rows)).toEqual({ n: 25, early: 3, onTime: 19, late: 3, sumDelay: 1500 });
    expect(groupCounts(rows, (r) => r.k).get('a')).toEqual({ n: 20, early: 1, onTime: 16, late: 3, sumDelay: 1800 });
  });
  it('formats shares, delays and trip times', () => {
    expect(pct(19, 25)).toBe(76);
    expect(pct(0, 0)).toBeNull();
    expect(formatAvgDelay(1500, 25)).toBe('+1.0 min');
    expect(formatAvgDelay(-300, 5)).toBe('−1.0 min');
    expect(formatAvgDelay(0, 0)).toBe('–');
    expect(formatTripStart(29700)).toBe('8:15 am');
    expect(formatTripStart(87000)).toBe('12:10 am');
  });
});
