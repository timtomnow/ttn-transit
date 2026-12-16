// Load a GTFS feed's .txt files into memory from a folder, a .zip file, or a URL.

import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

export type FeedFiles = Map<string, string>;

/** BC Transit's live static feed for Nanaimo (operatorIds=41). See docs/data-sources.md. */
export const LIVE_GTFS_URL = 'https://bct.tmix.se/Tmix.Cap.TdExport.WebApi/gtfs/?operatorIds=41';

function fromDir(dir: string): FeedFiles {
  // Accept either the feed folder itself, or a parent holding exactly one feed
  // folder (sample-files/GTFS/ contains a hash-named subfolder).
  if (!fs.existsSync(path.join(dir, 'stops.txt'))) {
    const subs = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'stops.txt')));
    if (subs.length !== 1) {
      throw new Error(`No GTFS feed (stops.txt) found in ${dir} or exactly one subfolder of it`);
    }
    return fromDir(path.join(dir, subs[0].name));
  }
  const files: FeedFiles = new Map();
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.txt')) files.set(name, fs.readFileSync(path.join(dir, name), 'utf8'));
  }
  return files;
}

export function fromZipBytes(bytes: Uint8Array): FeedFiles {
  const entries = unzipSync(bytes);
  const files: FeedFiles = new Map();
  for (const [name, data] of Object.entries(entries)) {
    const base = path.basename(name);
    if (base.endsWith('.txt')) files.set(base, strFromU8(data));
  }
  return files;
}

/** Download a zip to `cachePath` (kept for debugging) and return its bytes. */
export async function download(url: string, cachePath: string): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { 'User-Agent': 'nansit-gtfs-build' } });
  if (!res.ok) throw new Error(`GTFS download failed: HTTP ${res.status} ${res.statusText}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, bytes);
  return bytes;
}

export async function readFeed(from: string, cacheDir = '.cache'): Promise<FeedFiles> {
  if (/^https?:\/\//.test(from)) {
    const bytes = await download(from, path.join(cacheDir, 'gtfs-live.zip'));
    return fromZipBytes(bytes);
  }
  const stat = fs.statSync(from);
  if (stat.isDirectory()) return fromDir(from);
  return fromZipBytes(new Uint8Array(fs.readFileSync(from)));
}
