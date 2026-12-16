// CLI: build public/data/ from a GTFS feed.
//
//   tsx scripts/gtfs/build.ts --from sample-files/GTFS        # folder (or its parent)
//   tsx scripts/gtfs/build.ts --from path/to/feed.zip
//   tsx scripts/gtfs/build.ts --live                          # download BC Transit's live feed
//   options: --out public/data
//
// Fails (non-zero exit) on any data problem, so CI never deploys broken data.

import { buildDataset } from './buildDataset';
import { LIVE_GTFS_URL, readFeed } from './readFeed';
import { writeDataset } from './writeDataset';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;

function todayYmd(tz: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()).replace(/-/g, '');
}

async function main() {
  const live = process.argv.includes('--live');
  const from = live ? LIVE_GTFS_URL : arg('from');
  const out = arg('out') ?? 'public/data';
  if (!from) {
    console.error('Usage: build.ts --from <folder|zip> | --live  [--out public/data]');
    process.exit(2);
  }

  const t0 = Date.now();
  console.log(`GTFS: reading ${from}`);
  const files = await readFeed(from);
  const ds = buildDataset(files, { source: live ? 'live' : from.includes('sample-files') ? 'sample' : from });
  const report = writeDataset(ds, out);

  const { counts, feedStart, feedEnd, feedVersion } = ds.meta;
  console.log(
    `GTFS: ${counts.routes} routes, ${counts.stops} stops, ${counts.trips} trips → ` +
      `${counts.patterns} patterns / ${counts.timings} timings, ${counts.shapes} shapes`,
  );
  console.log(`GTFS: feed ${feedVersion} covers ${feedStart}–${feedEnd}`);
  console.log(
    `GTFS: wrote ${report.files} files to ${out}: ${kb(report.rawBytes)} raw, ` +
      `${kb(report.gzipBytes)} gzipped (${Date.now() - t0} ms)`,
  );

  if (counts.routes === 0 || counts.trips === 0) throw new Error('Feed has no routes or trips');
  if (live && feedEnd && feedEnd < todayYmd(ds.meta.timezone)) {
    throw new Error(`Live feed already expired (feed_end_date ${feedEnd})`);
  }
}

main().catch((err) => {
  console.error(`GTFS build failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
