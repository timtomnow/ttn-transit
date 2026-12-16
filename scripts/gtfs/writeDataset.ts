import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Dataset } from './buildDataset';

export type WriteReport = { files: number; rawBytes: number; gzipBytes: number };

/** Write the dataset to `outDir` (replacing any previous build) and report sizes. */
export function writeDataset(ds: Dataset, outDir: string): WriteReport {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, 'route'), { recursive: true });

  const report: WriteReport = { files: 0, rawBytes: 0, gzipBytes: 0 };
  const write = (rel: string, value: unknown) => {
    const json = JSON.stringify(value);
    fs.writeFileSync(path.join(outDir, rel), json);
    report.files++;
    report.rawBytes += Buffer.byteLength(json);
    report.gzipBytes += gzipSync(json).length;
  };

  write('meta.json', ds.meta);
  write('routes.json', ds.routes);
  write('stops.json', ds.stops);
  write('services.json', ds.services);
  for (const [routeId, file] of ds.routeFiles) {
    write(`route/${encodeURIComponent(routeId)}.json`, file);
  }
  return report;
}
