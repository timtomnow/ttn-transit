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
