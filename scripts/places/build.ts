// npm run places:build: places/osm.json + places/curated.csv → places/places.json
// (Phase 14). Offline and deterministic: run it after editing curated.csv.
// places.test.ts fails `npm run check` if places.json is out of date.

import fs from 'node:fs';
import { gzipSync } from 'node:zlib';
import { parseCsv } from '../gtfs/csv';
import { mergePlaces, type CuratedRow, type OsmPlaces } from './merge';

export const PLACES_DIR = 'places';
export const OSM_FILE = `${PLACES_DIR}/osm.json`;
export const CURATED_FILE = `${PLACES_DIR}/curated.csv`;
export const PLACES_FILE = `${PLACES_DIR}/places.json`;

/** The merge as `places:build` runs it, as the exact text it writes. */
export function placesJsonText(dir = '.'): string {
  const osm = JSON.parse(fs.readFileSync(`${dir}/${OSM_FILE}`, 'utf8')) as OsmPlaces;
  const curated = parseCsv(fs.readFileSync(`${dir}/${CURATED_FILE}`, 'utf8')) as CuratedRow[];
  return `${JSON.stringify(mergePlaces(osm, curated))}\n`;
}

export function buildPlacesFile(): void {
  const text = placesJsonText();
  fs.writeFileSync(PLACES_FILE, text);
  const file = JSON.parse(text) as { places: unknown[]; streets: unknown[] };
  console.log(
    `Places: wrote ${PLACES_FILE}: ${file.places.length} places, ${file.streets.length} streets, ` +
      `${(text.length / 1024).toFixed(0)} KB (${(gzipSync(text).length / 1024).toFixed(0)} KB gzipped).`,
  );
}

if (process.argv[1]?.endsWith('build.ts')) {
  try {
    buildPlacesFile();
  } catch (err) {
    console.error(`places:build failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
