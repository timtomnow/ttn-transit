// Admin totals (Phase 10B): supabase/migrations/0002_usage.sql's
// admin_usage and admin_account_stats. Both refuse anyone but the admin,
// and neither returns an email, a user id or anyone's trips.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { UsageRow } from '@/lib/usage/metrics';

export type AdminUsage = {
  rows: UsageRow[];
  opensByHour: { hour: number; count: number }[];
};

export type AccountStats = {
  accounts: number;
  emailOptIn: number;
  syncedLast30Days: number;
  savedTrips: number;
  accountsWithTrips: number;
  newByDay: { day: string; count: number }[];
  termsVersions: Record<string, number>;
};

/** `from`/`to` are local days (YYYY-MM-DD), inclusive; null = no limit. */
export async function fetchAdminUsage(
  sb: SupabaseClient,
  from: string | null,
  to: string | null,
  includeAdmin: boolean,
): Promise<AdminUsage> {
  const { data, error } = await sb.rpc('admin_usage', { p_from: from, p_to: to, p_include_admin: includeAdmin });
  if (error) throw new Error(error.message);
  return data as AdminUsage;
}

export async function fetchAccountStats(sb: SupabaseClient, includeAdmin: boolean): Promise<AccountStats> {
  const { data, error } = await sb.rpc('admin_account_stats', { p_include_admin: includeAdmin });
  if (error) throw new Error(error.message);
  return data as AccountStats;
}

// ───────── On-time (Phase 13) ─────────

export type OntimeCounts = { n: number; early: number; onTime: number; late: number; sumDelay: number };
export type OntimeResult = {
  byRouteDay: (OntimeCounts & { day: string; routeId: string })[];
  byStop: (OntimeCounts & { routeId: string; stopId: string })[];
  byHour: (OntimeCounts & { hour: number })[];
  worstTrips: {
    routeId: string;
    directionId: number;
    tripStart: number;
    headsign: string;
    days: number;
    n: number;
    late: number;
    early: number;
    avgDelay: number;
    maxDelay: number;
  }[];
  /** Trips most often cancelled or with no bus assigned (absent before migration 0004). */
  missedTrips?: {
    routeId: string;
    directionId: number;
    tripStart: number;
    headsign: string;
    canceled: number;
    unassigned: number;
  }[];
  /** `unassigned` is absent before migration 0004. */
  coverage: { day: string; routeId: string; scheduled: number | null; observed: number; canceled: number; unassigned?: number }[];
};

export async function fetchOntime(
  sb: SupabaseClient,
  from: string | null,
  to: string | null,
  routeId: string | null,
): Promise<OntimeResult> {
  const { data, error } = await sb.rpc('admin_ontime', { p_from: from, p_to: to, p_route_id: routeId });
  if (error) throw new Error(error.message);
  return data as OntimeResult;
}

/** The watched routes; with `routeId` + `on`, add or remove one first. */
export async function ontimeWatch(sb: SupabaseClient, routeId?: string, on?: boolean): Promise<string[]> {
  const { data, error } = await sb.rpc('admin_ontime_watch', { p_route_id: routeId ?? null, p_on: on ?? null });
  if (error) throw new Error(error.message);
  return data as string[];
}
