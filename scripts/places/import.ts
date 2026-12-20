// npm run places:import: the owner's routine for refreshing the place list
// (Phase 14). Downloads landmarks and streets around the bus service area
// from OpenStreetMap (via the Overpass API), writes places/osm.json, then
// runs the same merge as `places:build`. Only the owner runs this; the app
// never contacts OpenStreetMap or Overpass. Review the git diff, then commit.
//
//   npm run places:import [-- --endpoint https://overpass.kumi.systems/api/interpreter]

import fs from 'node:fs';
import type { StopInfo } from '../../src/data/types';
import { addNearestStreets, bboxAround, limitToServiceArea, nearAnyStop } from './area';
import { buildPlacesFile } from './build';
import { fetchOverpass, OVERPASS_ENDPOINTS, overpassQueries, placesFromOsm, streetsFromOsm } from './osm';
import { osmJsonText, type OsmPlaces } from './merge';

const STOPS = 'public/data/stops.json';
const OUT = 'places/osm.json';

async function main() {
  const arg = process.argv.indexOf('--endpoint');
  const endpoints = arg > 0 ? [process.argv[arg + 1]] : OVERPASS_ENDPOINTS;
  if (!fs.existsSync(STOPS)) throw new Error(`${STOPS} is missing: run npm run gtfs:live (or gtfs:sample) first`);
  const stops = (JSON.parse(fs.readFileSync(STOPS, 'utf8')) as StopInfo[]).filter((s) => s.routes.length);
  const bbox = bboxAround(stops);
  const q = overpassQueries(bbox);
  console.log(`Places: ${stops.length} served stops; area ${JSON.stringify(bbox)}`);

  console.log('Places: downloading landmarks …');
  const placeEls = await fetchOverpass(q.places, endpoints);
  console.log(`Places: ${placeEls.length} landmark elements. Downloading streets …`);
  const streetEls = await fetchOverpass(q.streets, endpoints);
  console.log(`Places: ${streetEls.length} street ways.`);

  const allPlaces = placesFromOsm(placeEls);
  const allStreets = streetsFromOsm(streetEls, allPlaces);
  const { places, streets } = limitToServiceArea(allPlaces, allStreets, nearAnyStop(stops));
  addNearestStreets(places, streets);
  const osm: OsmPlaces = { osmDate: new Date().toISOString().slice(0, 10), places, streets };
  fs.writeFileSync(OUT, osmJsonText(osm));
  console.log(`Places: wrote ${OUT}: ${places.length} places, ${streets.length} streets (within the service area).`);

  buildPlacesFile();
}

main().catch((err: unknown) => {
  console.error(`places:import failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
