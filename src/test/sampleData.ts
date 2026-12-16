// Test fixture: the 2026-12-16 BC Transit snapshot in sample-files/, built
// in memory with the real pipeline (no dependency on public/data/).
// Covers service days 2026-12-14 … 2027-01-02, America/Vancouver.

import { buildDataset, type Dataset } from '../../scripts/gtfs/buildDataset';
import { readFeed } from '../../scripts/gtfs/readFeed';
import { makeContext, type ScheduleContext } from '@/lib/schedule';
import { localToMs } from '@/lib/time';

let cached: Promise<{ ds: Dataset; ctx: ScheduleContext }> | null = null;

export function sampleData() {
  cached ??= readFeed('sample-files/GTFS').then((files) => {
    const ds = buildDataset(files, { source: 'sample', builtAt: 0 });
    return { ds, ctx: makeContext(ds.routeFiles.values(), ds.services) };
  });
  return cached;
}

/**
 * Unix ms for a Nanaimo wall-clock time, e.g. local('2026-12-16T08:00').
 * Goes through the app's own time maths, so tests never hard-code a UTC offset
 * (BC's offset rules changed in 2026; see BC_PERMANENT_PDT_FROM).
 */
export function local(isoLocal: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(isoLocal);
  if (!m) throw new Error(`Bad local time ${isoLocal}`);
  return localToMs(`${m[1]}${m[2]}${m[3]}`, +m[4] * 3600 + +m[5] * 60 + +(m[6] ?? 0));
}
