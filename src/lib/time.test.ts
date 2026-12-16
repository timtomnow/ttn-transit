import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addDaysYmd,
  BC_PERMANENT_PDT_FROM,
  daysBetweenYmd,
  formatYmd,
  gtfsTimeToMs,
  hhmmToSec,
  localParts,
  localToMs,
  serviceDayStartMs,
  tzOffsetMs,
  weekdayOfYmd,
} from './time';
import { decodeTripUpdates } from '../../worker/src/decode';

const iso = (ms: number) => new Date(ms).toISOString();
const H = 3600_000;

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

describe('America/Vancouver (BC permanent daylight time)', () => {
  it('matches BC Transit’s own feed: UTC−7 in December 2026', () => {
    // A trip update predicts trip 4028318 departing stop_sequence 29 (scheduled
    // 09:22) 90 s early. Its absolute timestamp pins down the real UTC offset,
    // independent of any tz database. (The decoder reports the departure delay.)
    const pb = new Uint8Array(fs.readFileSync('sample-files/GTFS/tripupdates.pb'));
    const tu = decodeTripUpdates(pb).tripUpdates.find((t) => t.tripId === '4028318:14947558:14954572')!;
    const stu = tu.stops.find((s) => s.seq === 29)!;
    expect(stu.delay).toBe(-90);
    const scheduled = (stu.dep ?? stu.arr!) - stu.delay! * 1000;
    expect(localParts(scheduled)).toMatchObject({ ymd: '20261216', secOfDay: hhmmToSec('09:22') });
    expect(tzOffsetMs(scheduled)).toBe(-7 * H);
  });

  it('stays on UTC−7 year-round after the change, whatever the runtime tz data says', () => {
    for (const d of ['2026-12-16T12:00:00Z', '2027-01-15T12:00:00Z', '2027-07-15T12:00:00Z', '2030-12-01T12:00:00Z']) {
      expect(tzOffsetMs(Date.parse(d))).toBe(-7 * H);
    }
    expect(tzOffsetMs(BC_PERMANENT_PDT_FROM - 1000)).toBe(-7 * H); // was already PDT
    expect(tzOffsetMs(Date.parse('2026-01-15T12:00:00Z'))).toBe(-8 * H); // old PST winter
  });

  it('converts local wall time', () => {
    expect(iso(localToMs('20261216', hhmmToSec('08:15')))).toBe('2026-12-16T15:15:00.000Z');
    expect(localParts(Date.parse('2026-12-17T06:30:00Z'))).toEqual({
      ymd: '20261216',
      secOfDay: 23 * 3600 + 30 * 60,
      weekday: 3,
    });
  });

  it('puts GTFS times past 24:00 on the next calendar day', () => {
    // 24:03 on service day Wed Dec 16 = 00:03 Thu Dec 17 local
    const ms = gtfsTimeToMs('20261216', 24 * 3600 + 180);
    expect(iso(ms)).toBe('2026-12-17T07:03:00.000Z');
    expect(localParts(ms).ymd).toBe('20261217');
  });
});

// DST mechanics, tested on a zone that still changes clocks.
describe('DST handling (America/Los_Angeles)', () => {
  const LA = 'America/Los_Angeles';

  it('handles spring-forward (Mar 14 2027) per GTFS "noon minus 12h"', () => {
    // 08:00 that day is 08:00 PDT (UTC−7)
    expect(iso(gtfsTimeToMs('20270314', 8 * 3600, LA))).toBe('2027-03-14T15:00:00.000Z');
    // the service day "starts" at 23:00 PST the evening before (noon − 12 h)
    expect(iso(serviceDayStartMs('20270314', LA))).toBe('2027-03-14T07:00:00.000Z');
    // non-existent 02:30 lands at 03:30 PDT
    expect(iso(localToMs('20270314', hhmmToSec('02:30'), LA))).toBe('2027-03-14T10:30:00.000Z');
  });

  it('handles fall-back (Nov 7 2027)', () => {
    expect(iso(gtfsTimeToMs('20271107', 8 * 3600, LA))).toBe('2027-11-07T16:00:00.000Z'); // 08:00 PST
    expect(iso(gtfsTimeToMs('20271106', 8 * 3600, LA))).toBe('2027-11-06T15:00:00.000Z'); // 08:00 PDT
    // 01:30 happens twice; take the first (PDT)
    expect(iso(localToMs('20271107', hhmmToSec('01:30'), LA))).toBe('2027-11-07T08:30:00.000Z');
  });

  it('rejects malformed HH:MM', () => {
    expect(() => hhmmToSec('8.15')).toThrow();
  });
});
