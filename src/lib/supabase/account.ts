// Account calls (profile, consent, terms, delete). The functions they call
// are defined in supabase/migrations/0001_accounts.sql.

import type { SupabaseClient } from '@supabase/supabase-js';

export type Profile = {
  id: string;
  isAdmin: boolean;
  termsVersion: string;
  termsAcceptedAt: string;
  emailOptIn: boolean;
};

export async function fetchProfile(sb: SupabaseClient, userId: string): Promise<Profile | null> {
  const { data, error } = await sb
    .from('profiles')
    .select('id, is_admin, terms_version, terms_accepted_at, email_opt_in')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    id: data.id as string,
    isAdmin: Boolean(data.is_admin),
    termsVersion: data.terms_version as string,
    termsAcceptedAt: data.terms_accepted_at as string,
    emailOptIn: Boolean(data.email_opt_in),
  };
}

async function rpc(sb: SupabaseClient, fn: string, args?: Record<string, unknown>): Promise<void> {
  const { error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
}

export const acceptTerms = (sb: SupabaseClient, version: string) => rpc(sb, 'accept_terms', { p_version: version });

export const setEmailOptIn = (sb: SupabaseClient, optIn: boolean, wordingVersion: string) =>
  rpc(sb, 'set_email_opt_in', { p_opt_in: optIn, p_wording_version: wordingVersion });

export const deleteMyAccount = (sb: SupabaseClient) => rpc(sb, 'delete_my_account');
