// Test fixture: the realtime snapshot in sample-files/GTFS/*.pb, decoded with
// the Worker's own decoder into the JSON the app receives. Captured at the
// same moment as the static sample (Wed 2026-12-16 ~09:20 PDT).

import fs from 'node:fs';
import { RT_SCHEMA_VERSION, type RtAllResponse } from '@/data/realtimeTypes';
import { decodeAlerts, decodeTripUpdates, decodeVehicles } from '../../worker/src/decode';

const pb = (name: string) => new Uint8Array(fs.readFileSync(`sample-files/GTFS/${name}.pb`));

export function sampleRealtime(): RtAllResponse {
  const v = decodeVehicles(pb('vehicleupdates'));
  const t = decodeTripUpdates(pb('tripupdates'));
  const a = decodeAlerts(pb('alerts'));
  return {
    v: RT_SCHEMA_VERSION,
    vehicles: v.vehicles,
    tripUpdates: t.tripUpdates,
    alerts: a.alerts,
    meta: {
      vehicles: { feedTs: v.feedTs, fetchedAt: v.feedTs! },
      tripUpdates: { feedTs: t.feedTs, fetchedAt: t.feedTs! },
      alerts: { feedTs: a.feedTs, fetchedAt: a.feedTs! },
    },
  };
}

/** The snapshot's "now": the vehicle feed timestamp. */
export const SNAPSHOT_NOW = 1797438030000; // 2026-12-16T16:20:30Z = 09:20:30 PDT
