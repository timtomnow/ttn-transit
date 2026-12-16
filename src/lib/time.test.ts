import { describe, expect, it } from 'vitest';
import {
  addDaysYmd,
  daysBetweenYmd,
  formatYmd,
  gtfsTimeToMs,
  hhmmToSec,
  localParts,
  localToMs,
  serviceDayStartMs,
  weekdayOfYmd,
} from './time';

const iso = (ms: number) => new Date(ms).toISOString();

describe('calendar dates', () => {
  it('adds days across month/year ends', () => {
    expect(addDaysYmd('20261231', 1)).toBe('20270101');
    expect(addDaysYmd('20270301', -1)).toBe('20270228');
    expect(daysBetweenYmd('20261216', '20270102')).toBe(17);
  });
  it('knows weekdays and formats', () => {
    expect(weekdayOfYmd('20261216')).toBe(3); // Wednesday
    expect(formatYmd('20270102')).toBe('Jan 2, 2027');
  });
});

describe('America/Vancouver', () => {
  it('converts local wall time on a normal (PST) day', () => {
    expect(iso(localToMs('20261216', hhmmToSec('08:15')))).toBe('2026-12-16T16:15:00.000Z');
    expect(localParts(Date.parse('2026-12-17T07:30:00Z'))).toEqual({
      ymd: '20261216',
      secOfDay: 23 * 3600 + 30 * 60,
      weekday: 3,
    });
  });

  it('puts GTFS times past 24:00 on the next calendar day', () => {
    // 24:03 on service day Wed Dec 16 = 00:03 Thu Dec 17 local
    const ms = gtfsTimeToMs('20261216', 24 * 3600 + 180);
    expect(iso(ms)).toBe('2026-12-17T08:03:00.000Z');
    expect(localParts(ms).ymd).toBe('20261217');
  });

  it('handles spring-forward (Mar 14 2027) per GTFS "noon minus 12h"', () => {
    // 08:00 that day is 08:00 PDT (UTC−7)
    expect(iso(gtfsTimeToMs('20270314', 8 * 3600))).toBe('2027-03-14T15:00:00.000Z');
    // the service day "starts" at 23:00 PST the evening before (noon − 12 h)
    expect(iso(serviceDayStartMs('20270314'))).toBe('2027-03-14T07:00:00.000Z');
    // non-existent 02:30 lands at 03:30 PDT
    expect(iso(localToMs('20270314', hhmmToSec('02:30')))).toBe('2027-03-14T10:30:00.000Z');
  });

  it('handles fall-back (Nov 7 2027)', () => {
    expect(iso(gtfsTimeToMs('20271107', 8 * 3600))).toBe('2027-11-07T16:00:00.000Z'); // 08:00 PST
    expect(iso(gtfsTimeToMs('20271106', 8 * 3600))).toBe('2027-11-06T15:00:00.000Z'); // 08:00 PDT
    // 01:30 happens twice; take the first (PDT)
    expect(iso(localToMs('20271107', hhmmToSec('01:30')))).toBe('2027-11-07T08:30:00.000Z');
  });

  it('rejects malformed HH:MM', () => {
    expect(() => hhmmToSec('8.15')).toThrow();
  });
});
