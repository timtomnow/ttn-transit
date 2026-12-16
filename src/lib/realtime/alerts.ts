import type { RtAlert, RtAlertEntity } from '@/data/realtimeTypes';

export type AlertScope = {
  routeIds?: readonly string[];
  stopIds?: readonly string[];
  tripIds?: readonly string[];
};

/** Active now: no periods = always; otherwise inside any period. */
export function isAlertActive(a: RtAlert, now: number): boolean {
  if (!a.periods.length) return true;
  return a.periods.some((p) => (p.start === undefined || p.start <= now) && (p.end === undefined || now < p.end));
}

function entityMatches(e: RtAlertEntity, s: AlertScope): boolean {
  const route = e.routeId ? !!s.routeIds?.includes(e.routeId) : undefined;
  const stop = e.stopId ? !!s.stopIds?.includes(e.stopId) : undefined;
  if (e.tripId) return !!s.tripIds?.includes(e.tripId);
  // "This route at this stop": the route must match; the stop too, unless the
  // caller didn't scope by stops (e.g. a route-wide query).
  if (route !== undefined && stop !== undefined) return route && (s.stopIds === undefined || stop);
  if (route !== undefined) return route;
  if (stop !== undefined) return stop;
  return true; // no selector = system-wide
}

const SEVERITY_RANK: Record<string, number> = { SEVERE: 0, WARNING: 1, INFO: 2, UNKNOWN_SEVERITY: 3 };

/**
 * Alerts that affect what the user is looking at, active at `now`, most
 * severe first. An alert with no informed entities is treated as system-wide.
 */
export function alertsFor(alerts: readonly RtAlert[], scope: AlertScope, now: number): RtAlert[] {
  return alerts
    .filter((a) => a.header.trim() || a.description.trim()) // the feed has some with no text at all
    .filter((a) => isAlertActive(a, now))
    .filter((a) => !a.entities.length || a.entities.some((e) => entityMatches(e, scope)))
    .sort((a, b) => (SEVERITY_RANK[a.severity ?? ''] ?? 3) - (SEVERITY_RANK[b.severity ?? ''] ?? 3));
}

/** A short title. Some BC Transit alerts have an empty header, so fall back to the description. */
export function alertTitle(a: RtAlert): string {
  if (a.header.trim()) return a.header.trim();
  const first = a.description.split(/(?<=[.!?])\s|\n/)[0]?.trim() ?? '';
  return first.length > 90 ? `${first.slice(0, 87)}…` : first || 'Service alert';
}

/** Is this a per-trip cancellation notice (the trip itself shows as canceled)? */
export function isTripCancellationAlert(a: RtAlert): boolean {
  return a.entities.length > 0 && a.entities.every((e) => !!e.tripId) && /cancel/i.test(a.header);
}
