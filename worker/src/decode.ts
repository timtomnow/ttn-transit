// GTFS-Realtime protobuf → compact JSON (src/data/realtimeTypes.ts).
// Runtime-agnostic: runs in the Worker and in Node tests.

import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import type {
  RtAlert,
  RtAlertEntity,
  RtStopTimeUpdate,
  RtTripUpdate,
  RtVehicle,
} from '../../src/data/realtimeTypes';

const { transit_realtime: rt } = GtfsRealtimeBindings;
type Long = { toNumber(): number };
type Num = number | Long | null | undefined;
type ITranslated = { translation?: { text?: string | null; language?: string | null }[] | null } | null;
type ITripDescriptor = {
  tripId?: string | null;
  routeId?: string | null;
  directionId?: number | null;
  startTime?: string | null;
  startDate?: string | null;
  scheduleRelationship?: number | null;
} | null;

/** protobufjs gives uint64 as Long objects; timestamps fit safely in a JS number. */
const num = (v: Num): number | undefined =>
  v === null || v === undefined ? undefined : typeof v === 'number' ? v : v.toNumber();
const ms = (sec: Num): number | undefined => {
  const n = num(sec);
  return n ? n * 1000 : undefined;
};
const str = (v: string | null | undefined): string | undefined => (v ? v : undefined);
const dir = (v: number | null | undefined): 0 | 1 | undefined => (v === 0 || v === 1 ? v : undefined);

/**
 * An optional field's value only if the feed actually set it. protobufjs
 * exposes proto2 defaults (0, first enum value) through the prototype for
 * absent fields, which would turn "unknown" into e.g. direction 0 or bearing 0.
 */
function opt<T extends object, K extends keyof T>(obj: T | null | undefined, key: K): T[K] | undefined {
  return obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

/** 'HH:MM:SS' → seconds (may exceed 24 h). */
export function startTimeToSec(t: string | null | undefined): number | undefined {
  const m = t ? /^(\d+):(\d{2}):(\d{2})$/.exec(t) : null;
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : undefined;
}

function tripFields(trip: ITripDescriptor) {
  return {
    tripId: str(trip?.tripId),
    routeId: str(trip?.routeId),
    directionId: dir(opt(trip, 'directionId')),
    startDate: str(trip?.startDate),
    startSec: startTimeToSec(trip?.startTime),
  };
}

/** Prefer English, else the first translation. */
function text(t: ITranslated): string {
  const list = t?.translation ?? [];
  const en = list.find((x) => !x.language || x.language.toLowerCase().startsWith('en'));
  return (en ?? list[0])?.text?.trim() ?? '';
}

/** Drop keys whose value is undefined so the JSON stays small. */
function compact<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

export function decodeFeed(bytes: Uint8Array) {
  const msg = rt.FeedMessage.decode(bytes);
  return { feedTs: ms(msg.header?.timestamp as Num), entities: msg.entity };
}

const VEHICLE_STATUS: Record<number, string> = ['INCOMING_AT', 'STOPPED_AT', 'IN_TRANSIT_TO'];

/** Enum number → name (protobufjs enum objects map both ways). */
function enumName(en: Record<number, string>, v: number | null | undefined): string | undefined {
  return v === null || v === undefined ? undefined : en[v];
}

export function decodeVehicles(bytes: Uint8Array): { feedTs?: number; vehicles: RtVehicle[] } {
  const { feedTs, entities } = decodeFeed(bytes);
  const vehicles: RtVehicle[] = [];
  for (const e of entities) {
    const v = e.vehicle;
    const pos = v?.position;
    if (!v || !pos) continue;
    vehicles.push(
      compact<RtVehicle>({
        id: str(v.vehicle?.id) ?? str(v.vehicle?.label) ?? e.id,
        label: str(v.vehicle?.label) !== str(v.vehicle?.id) ? str(v.vehicle?.label) : undefined,
        ...tripFields(v.trip ?? null),
        lat: Math.round(pos.latitude * 1e6) / 1e6,
        lon: Math.round(pos.longitude * 1e6) / 1e6,
        bearing: opt(pos, 'bearing') ?? undefined,
        speed: opt(pos, 'speed') ?? undefined,
        stopId: str(v.stopId),
        stopSeq: opt(v, 'currentStopSequence') ?? undefined,
        status: enumName(VEHICLE_STATUS, opt(v, 'currentStatus')) as RtVehicle['status'],
        occupancy: enumName(rt.VehiclePosition.OccupancyStatus, opt(v, 'occupancyStatus')),
        ts: ms(v.timestamp as Num),
      }),
    );
  }
  return { feedTs, vehicles };
}

const TRIP_CANCELED = rt.TripDescriptor.ScheduleRelationship.CANCELED;
const STU = rt.TripUpdate.StopTimeUpdate.ScheduleRelationship;

export function decodeTripUpdates(bytes: Uint8Array): { feedTs?: number; tripUpdates: RtTripUpdate[] } {
  const { feedTs, entities } = decodeFeed(bytes);
  const tripUpdates: RtTripUpdate[] = [];
  for (const e of entities) {
    const tu = e.tripUpdate;
    if (!tu) continue;
    const stops: RtStopTimeUpdate[] = (tu.stopTimeUpdate ?? []).map((s) => {
      const arr = ms(s.arrival?.time as Num);
      const dep = ms(s.departure?.time as Num);
      return compact<RtStopTimeUpdate>({
        stopId: str(s.stopId),
        seq: opt(s, 'stopSequence') ?? undefined,
        arr: arr ?? dep,
        dep: dep !== undefined && dep !== arr ? dep : undefined,
        delay: opt(s.departure, 'delay') ?? opt(s.arrival, 'delay') ?? undefined,
        skipped: s.scheduleRelationship === STU.SKIPPED || undefined,
        noData: s.scheduleRelationship === STU.NO_DATA || undefined,
      });
    });
    tripUpdates.push(
      compact<RtTripUpdate>({
        ...tripFields(tu.trip ?? null),
        canceled: tu.trip?.scheduleRelationship === TRIP_CANCELED,
        delay: opt(tu, 'delay') ?? undefined,
        vehicleId: str(tu.vehicle?.id),
        ts: ms(tu.timestamp as Num),
        stops,
      }),
    );
  }
  return { feedTs, tripUpdates };
}

export function decodeAlerts(bytes: Uint8Array): { feedTs?: number; alerts: RtAlert[] } {
  const { feedTs, entities } = decodeFeed(bytes);
  const alerts: RtAlert[] = [];
  for (const e of entities) {
    const a = e.alert;
    if (!a) continue;
    alerts.push(
      compact<RtAlert>({
        id: e.id,
        header: text(a.headerText as ITranslated),
        description: text(a.descriptionText as ITranslated),
        url: text(a.url as ITranslated) || undefined,
        cause: enumName(rt.Alert.Cause, opt(a, 'cause')),
        effect: enumName(rt.Alert.Effect, opt(a, 'effect')),
        severity: enumName(rt.Alert.SeverityLevel, opt(a, 'severityLevel')),
        periods: (a.activePeriod ?? []).map((p) =>
          compact({ start: ms(p.start as Num), end: ms(p.end as Num) }),
        ),
        entities: (a.informedEntity ?? []).map((ie) =>
          compact<RtAlertEntity>({
            routeId: str(ie.routeId) ?? str(ie.trip?.routeId),
            stopId: str(ie.stopId),
            tripId: str(ie.trip?.tripId),
            directionId: dir(opt(ie, 'directionId')),
          }),
        ),
      }),
    );
  }
  return { feedTs, alerts };
}
