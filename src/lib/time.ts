// Time helpers. Schedule maths (service days, >24h times, DST) arrives in
// Phase 2. The timezone is always America/Vancouver (see CLAUDE.md).

export const TRANSIT_TZ = 'America/Vancouver';

/** 'YYYYMMDD' → e.g. 'Jan 2, 2027'. A calendar date, so no timezone shift. */
export function formatYmd(ymd: string, opts: Intl.DateTimeFormatOptions = {}): string {
  if (!/^\d{8}$/.test(ymd)) return ymd;
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...opts,
  }).format(d);
}
