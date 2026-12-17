// Anonymous usage counters (Phase 10B, plan.md §5.4): the allow-list and the
// wire format, shared by the app (lib/analytics.ts) and the Worker (POST /ev).
// supabase/migrations/0002_usage.sql repeats the same list in SQL; keep the
// three in step. Rule: count things, never people. No user/device/install
// ids, no stop ids, no location, no free text.

export const USAGE_SCHEMA_VERSION = 1;

/** Every event the app may count. */
export const USAGE_EVENTS = [
  'first_open',
  'active_day',
  'active_week',
  'active_month',
  'app_open',
  'mode_guest',
  'mode_account',
  'trip_created',
  'trip_edited',
  'trip_deleted',
  'trip_viewed',
  'trip_route_viewed',
  'route_viewed',
  'view_linear',
  'view_map',
  'wizard_started',
  'wizard_completed',
] as const;
export type UsageEventName = (typeof USAGE_EVENTS)[number];

/** Events that carry a route_id (and must). All others never do. */
export const ROUTE_EVENTS: ReadonlySet<UsageEventName> = new Set(['trip_route_viewed', 'route_viewed']);

export const PLATFORMS = ['ios', 'android', 'desktop', 'other'] as const;
export type UsagePlatform = (typeof PLATFORMS)[number];

/**
 * One counter increment on the wire. Short keys keep batches small.
 * Every field is from a fixed set or a strict format.
 */
export type UsageEvent = {
  /** Event name (allow-listed). */
  e: UsageEventName;
  /** Local (America/Vancouver) day, YYYY-MM-DD. */
  d: string;
  /** Local hour, 0–23. */
  h: number;
  /** route_id, only for ROUTE_EVENTS. */
  r?: string;
  p: UsagePlatform;
  /** Installed app (true) or browser tab. */
  s: boolean;
  /** App version, e.g. 0.1.0. */
  v: string;
  /** Sent from a device where the admin has logged in (testing, not real use). */
  a: boolean;
  /** How many times (identical events are merged before sending). */
  n: number;
};

export type UsageBatch = { v: typeof USAGE_SCHEMA_VERSION; events: UsageEvent[] };

export const MAX_BATCH = 20;
export const MAX_COUNT = 50;

const EVENT_SET: ReadonlySet<string> = new Set(USAGE_EVENTS);
const PLATFORM_SET: ReadonlySet<string> = new Set(PLATFORMS);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * A route_id such as `5-NAN`. It must contain a letter: stop ids are digits
 * only, so a stop id can never pass as a route.
 */
const ROUTE_RE = /^(?=.*[A-Za-z])[A-Za-z0-9._-]{1,32}$/;
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
export const isRouteIdShape = (r: string) => ROUTE_RE.test(r);
const KEYS = new Set(['e', 'd', 'h', 'r', 'p', 's', 'v', 'a', 'n']);

/**
 * Returns a clean copy of `x` if it's a valid event, else null. Unknown keys
 * make it invalid (nothing extra can ride along).
 */
export function validateUsageEvent(x: unknown): UsageEvent | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (Object.keys(o).some((k) => !KEYS.has(k))) return null;
  const { e, d, h, r, p, s, v, a, n } = o;
  if (typeof e !== 'string' || !EVENT_SET.has(e)) return null;
  if (typeof d !== 'string' || !DAY_RE.test(d)) return null;
  if (typeof h !== 'number' || !Number.isInteger(h) || h < 0 || h > 23) return null;
  const needsRoute = ROUTE_EVENTS.has(e as UsageEventName);
  if (needsRoute ? typeof r !== 'string' || !ROUTE_RE.test(r) : r !== undefined) return null;
  if (typeof p !== 'string' || !PLATFORM_SET.has(p)) return null;
  if (typeof s !== 'boolean' || typeof a !== 'boolean') return null;
  if (typeof v !== 'string' || !VERSION_RE.test(v)) return null;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_COUNT) return null;
  const out: UsageEvent = { e: e as UsageEventName, d, h, p: p as UsagePlatform, s, v, a, n };
  if (needsRoute) out.r = r as string;
  return out;
}

/** Valid events of a batch, or null if the batch itself is malformed. */
export function validateUsageBatch(x: unknown): UsageEvent[] | null {
  if (!x || typeof x !== 'object') return null;
  const b = x as Record<string, unknown>;
  if (b.v !== USAGE_SCHEMA_VERSION || !Array.isArray(b.events)) return null;
  if (b.events.length === 0 || b.events.length > MAX_BATCH) return null;
  return b.events.map(validateUsageEvent).filter((ev): ev is UsageEvent => ev !== null);
}
