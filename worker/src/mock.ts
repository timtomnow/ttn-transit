// Mock entry (`npm run worker:mock`): serves the 2026-12-16 sample snapshot from
// sample-files/GTFS/*.pb instead of BC Transit, for offline dev and
// deterministic UI work. Responses carry `mock: true`. Timestamps are the
// snapshot's (Wed 2026-12-16 ~09:00 PST), not "now".

import alerts from '../../sample-files/GTFS/alerts.pb';
import tripUpdates from '../../sample-files/GTFS/tripupdates.pb';
import vehicles from '../../sample-files/GTFS/vehicleupdates.pb';
import { workerFor } from './index';
import type { FeedSource } from './handler';

const FIXTURES = { vehicles, tripUpdates, alerts };

const fixtureSource: FeedSource = {
  mock: true,
  async fetch(feed) {
    return new Uint8Array(FIXTURES[feed]);
  },
};

export default workerFor(fixtureSource);
