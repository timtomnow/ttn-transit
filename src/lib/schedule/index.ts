// Schedule engine (plan.md Phase 2): pure functions over the generated data.
// No React, no fetching. Callers load route files and services, then build a
// context with makeContext().

export {
  buildServiceIndex,
  makeContext,
  indexesOf,
  type ScheduleContext,
  type ServiceIndex,
} from './context';
export { departuresAt, type DeparturesOptions, type ScheduledStopEvent } from './departures';
export {
  tripOptions,
  tripOptionsAround,
  legSpanOnPattern,
  spansOf,
  type TripOption,
  type TripOptionStop,
} from './tripOptions';
export {
  routeStopLists,
  stopsServedBy,
  alightOptions,
  type RouteStopList,
  type RouteStopEntry,
  type AlightOption,
} from './stops';
export { feedWindowStatus, type FeedWindowStatus } from './feed';
export { departureAnchor, type DepartureAnchor } from './anchor';
