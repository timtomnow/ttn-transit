// The Supabase browser client, loaded on demand: guests never download
// supabase-js (~50 KB gz). It holds the public ANON key only; row-level
// security in supabase/migrations decides what each user may read or write.
// The service-role key never touches the frontend.

import type { SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/** Both env vars set. When false, the app is guest-only and "Log in" is hidden. */
export const isSupabaseConfigured = Boolean(url && anonKey);

/** Where supabase-js keeps the session in localStorage. */
export const AUTH_STORAGE_KEY = 'ttn-transit-auth';

let clientPromise: Promise<SupabaseClient> | null = null;

/** Load (once) and return the client. Only call when `isSupabaseConfigured`. */
export function loadSupabase(): Promise<SupabaseClient> {
  if (!isSupabaseConfigured) return Promise.reject(new Error('Supabase is not configured'));
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(url!, anonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // Picks up the session when an emailed confirmation link opens the app.
        detectSessionInUrl: true,
        storageKey: AUTH_STORAGE_KEY,
      },
    }),
  );
  return clientPromise;
}

/** A saved session exists, so the client is worth loading at startup. */
export function hasStoredSession(): boolean {
  try {
    return localStorage.getItem(AUTH_STORAGE_KEY) != null;
  } catch {
    return false;
  }
}

/** The page was opened from an emailed link that carries a session (or an error). */
export function urlHasAuthResult(): boolean {
  const h = typeof window === 'undefined' ? '' : window.location.hash;
  return /(^|[#&])(access_token|error_description)=/.test(h);
}
