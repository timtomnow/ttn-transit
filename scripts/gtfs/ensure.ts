// Runs before `dev` and `build`: if public/data/ hasn't been generated yet,
// build it from sample-files/ so a fresh clone just works. Never overwrites
// existing data (CI builds live data first with `npm run gtfs:live`).

import fs from 'node:fs';
import { buildDataset } from './buildDataset';
import { readFeed } from './readFeed';
import { writeDataset } from './writeDataset';

const OUT = 'public/data';

if (fs.existsSync(`${OUT}/meta.json`)) {
  process.exit(0);
}

console.log('GTFS: public/data/ missing, building from sample-files/GTFS …');
readFeed('sample-files/GTFS')
  .then((files) => {
    const report = writeDataset(buildDataset(files, { source: 'sample' }), OUT);
    console.log(`GTFS: wrote ${report.files} files (sample data).`);
  })
  .catch((err) => {
    console.error(`GTFS build failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
