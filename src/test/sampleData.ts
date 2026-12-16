// Test fixture: the 2026-12-16 BC Transit snapshot in sample-files/, built
// in memory with the real pipeline (no dependency on public/data/).
// Covers service days 2026-12-14 … 2027-01-02, America/Vancouver.

import { buildDataset, type Dataset } from '../../scripts/gtfs/buildDataset';
import { readFeed } from '../../scripts/gtfs/readFeed';
import { makeContext, type ScheduleContext } from '@/lib/schedule';

let cached: Promise<{ ds: Dataset; ctx: ScheduleContext }> | null = null;

export function sampleData() {
  cached ??= readFeed('sample-files/GTFS').then((files) => {
    const ds = buildDataset(files, { source: 'sample', builtAt: 0 });
    return { ds, ctx: makeContext(ds.routeFiles.values(), ds.services) };
  });
  return cached;
}

/** Unix ms for a local America/Vancouver wall time in the sample window (PST, UTC−8). */
export const pst = (isoLocal: string) => Date.parse(`${isoLocal}-08:00`);
