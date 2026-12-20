// Realtime client layer (plan.md Phase 4). Pure functions except client.ts
// (fetch). React wiring lives in src/hooks/useRealtime.ts.

export { canceledByAlertAt, indexRealtime, seqToIndex, rtStopIndex, type RealtimeIndex, type TripRef } from './match';
export {
  predictAt,
  scheduledAt,
  vehicleStopIndex,
  type Prediction,
  type PredictionKind,
  type TripTiming,
} from './predict';
export { vehicleProgress, type VehicleProgress } from './progress';
export { alertsFor, alertTitle, isAlertActive, isTripCancellationAlert, type AlertScope } from './alerts';
export {
  realtimeStatus,
  dataTimestamp,
  usable,
  LIVE_MAX_AGE_SEC,
  STALE_MAX_AGE_SEC,
  type RtStatus,
} from './status';
export {
  liveStopEvent,
  liveTripOption,
  isUnassigned,
  vehiclesFresh,
  UNASSIGNED_LEAD_MS,
  findPattern,
  isUpcoming,
  locateVehicle,
  type LiveStopEvent,
  type LiveTripOption,
  type LiveTrip,
} from './merge';
export { combinePositions, fetchRealtime, realtimeBaseUrl, realtimeUrl, type RtFeedSet } from './client';
export {
  alertCountsByRoute,
  boardableHeadsigns,
  busesByRoute,
  busesOnRoutes,
  describeBusPosition,
  isTripless,
  nextByStop,
  splitTripless,
  triplessNear,
  shortHeadsign,
  stopDay,
  routeCancellations,
  routeUnassigned,
  type Cancellation,
  type UnassignedTrip,
} from './explore';
export { approachingVehicles, tripAlerts, tripBoard, tripStopIds, type Journey, type TripBoard, type Transfer } from './trip';
export {
  LINEAR_BEFORE,
  LINEAR_MAX_BEFORE,
  linearBeforeFor,
  linearBuses,
  linearLine,
  slotOf,
  type LinearBus,
  type LinearLine,
  type LinearRole,
  type LinearStop,
} from './linear';
