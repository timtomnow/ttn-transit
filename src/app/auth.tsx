// Login state for the whole app (Phase 10): a context + useAuth(), like the
// theme provider. Supabase is loaded only when there's a saved session, an
// emailed link was opened, or the login screen asks for it, so guests never
// download it.
//
// Ways in (no name or profile fields are collected):
//   * email + password (Supabase Auth stores a bcrypt hash; we never see it)
//   * an emailed one-time code: typed into the app, so it works inside an
//     installed PWA (a link would open in the browser instead)
// Sign-up records the accepted terms version and the email opt-in through
// user metadata, which the database's sign-up trigger turns into the
// profile + consent-log rows.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { hasStoredSession, isSupabaseConfigured, loadSupabase, urlHasAuthResult } from '@/lib/supabase/client';
import { supabaseRemote } from '@/lib/supabase/remote';
import * as account from '@/lib/supabase/account';
import type { Profile } from '@/lib/supabase/account';
import { EMAIL_OPT_IN, TERMS_VERSION } from '@/lib/legal';
import { clearLocalAccountData, getSyncState, releaseLocalAccountData, updateSettings } from '@/db/repo';
import { runSync } from '@/db/sync';

export type AuthStatus = 'unconfigured' | 'loading' | 'signedOut' | 'signedIn';
export type AuthUser = { id: string; email: string };
/** `null` = success, otherwise a message to show. */
export type AuthError = string | null;

type AuthContextValue = {
  status: AuthStatus;
  user: AuthUser | null;
  /** undefined while loading; null if it couldn't be loaded. */
  profile: Profile | null | undefined;
  client: SupabaseClient | null;
  /** Load Supabase now (the login screen calls this). */
  prepare: () => void;
  signInWithPassword: (email: string, password: string) => Promise<AuthError>;
  /** Returns whether a confirmation code was emailed (no session yet). */
  signUpWithPassword: (email: string, password: string, emailOptIn: boolean) => Promise<{ error: AuthError; needsCode: boolean }>;
  /** Email a one-time code. `signup` creates the account (with the consent choices). */
  sendCode: (email: string, signup?: { emailOptIn: boolean }) => Promise<AuthError>;
  verifyCode: (email: string, code: string) => Promise<AuthError>;
  changePassword: (password: string) => Promise<AuthError>;
  setEmailOptIn: (optIn: boolean) => Promise<AuthError>;
  acceptCurrentTerms: () => Promise<AuthError>;
  signOut: (keepLocal: boolean) => Promise<void>;
  deleteAccount: (keepLocal: boolean) => Promise<AuthError>;
  syncNow: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

/** Turn Supabase's messages into plain language. */
export function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'Wrong email or password.';
  if (m.includes('email not confirmed')) return 'Please confirm your email first: use “Email me a code” to get a new code.';
  if (m.includes('token has expired') || m.includes('otp') || m.includes('invalid token'))
    return 'That code is wrong or has expired. Ask for a new one.';
  if (m.includes('rate limit') || m.includes('security purposes'))
    return 'Too many emails in a short time. Please wait a few minutes and try again.';
  if (m.includes('signups not allowed') || m.includes('user not found'))
    return 'No account with that email. Create one instead?';
  if (m.includes('failed to fetch') || m.includes('network')) return 'Can’t reach the server. Check your connection.';
  if (m.includes('should be different')) return 'The new password must be different from the old one.';
  return message;
}

const err = (e: unknown): string => friendlyAuthError(e instanceof Error ? e.message : String(e));

const redirectTo = () => window.location.origin + import.meta.env.BASE_URL;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(() =>
    !isSupabaseConfigured ? 'unconfigured' : hasStoredSession() || urlHasAuthResult() ? 'loading' : 'signedOut',
  );
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const started = useRef(false);

  const prepare = useCallback(() => {
    if (!isSupabaseConfigured || started.current) return;
    started.current = true;
    void loadSupabase()
      .then(async (sb) => {
        setClient(sb);
        sb.auth.onAuthStateChange((_event, next) => {
          setSession(next);
          setStatus(next ? 'signedIn' : 'signedOut');
        });
        const { data } = await sb.auth.getSession();
        setSession(data.session);
        setStatus(data.session ? 'signedIn' : 'signedOut');
      })
      .catch(() => setStatus('signedOut'));
  }, []);

  useEffect(() => {
    if (status === 'loading') prepare();
  }, [status, prepare]);

  const userId = session?.user.id;
  const user = useMemo<AuthUser | null>(
    () => (session ? { id: session.user.id, email: session.user.email ?? '' } : null),
    // Only identity matters; token refreshes create new session objects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, session?.user.email],
  );

  const refreshProfile = useCallback(async () => {
    if (!client || !userId) return;
    try {
      setProfile(await account.fetchProfile(client, userId));
    } catch {
      setProfile(null);
    }
  }, [client, userId]);

  useEffect(() => {
    setProfile(undefined);
    void refreshProfile();
  }, [refreshProfile]);

  const syncNow = useCallback(async () => {
    if (!client || !userId) return;
    if ((await getSyncState()).ownerId !== userId) return;
    await runSync(supabaseRemote(client, userId), userId);
  }, [client, userId]);

  const value = useMemo<AuthContextValue>(() => {
    const need = async () => {
      prepare();
      return loadSupabase();
    };
    return {
      status,
      user,
      profile,
      client,
      prepare,

      async signInWithPassword(email, password) {
        try {
          const sb = await need();
          const { error } = await sb.auth.signInWithPassword({ email, password });
          return error ? friendlyAuthError(error.message) : null;
        } catch (e) {
          return err(e);
        }
      },

      async signUpWithPassword(email, password, emailOptIn) {
        try {
          const sb = await need();
          const { data, error } = await sb.auth.signUp({
            email,
            password,
            options: {
              emailRedirectTo: redirectTo(),
              data: { terms_version: TERMS_VERSION, email_opt_in: emailOptIn, consent_wording: EMAIL_OPT_IN.version },
            },
          });
          if (error) return { error: friendlyAuthError(error.message), needsCode: false };
          return { error: null, needsCode: !data.session };
        } catch (e) {
          return { error: err(e), needsCode: false };
        }
      },

      async sendCode(email, signup) {
        try {
          const sb = await need();
          const { error } = await sb.auth.signInWithOtp({
            email,
            options: signup
              ? {
                  shouldCreateUser: true,
                  emailRedirectTo: redirectTo(),
                  data: { terms_version: TERMS_VERSION, email_opt_in: signup.emailOptIn, consent_wording: EMAIL_OPT_IN.version },
                }
              : { shouldCreateUser: false, emailRedirectTo: redirectTo() },
          });
          return error ? friendlyAuthError(error.message) : null;
        } catch (e) {
          return err(e);
        }
      },

      async verifyCode(email, code) {
        try {
          const sb = await need();
          const { error } = await sb.auth.verifyOtp({ email, token: code.trim(), type: 'email' });
          return error ? friendlyAuthError(error.message) : null;
        } catch (e) {
          return err(e);
        }
      },

      async changePassword(password) {
        try {
          const sb = await need();
          const { error } = await sb.auth.updateUser({ password });
          return error ? friendlyAuthError(error.message) : null;
        } catch (e) {
          return err(e);
        }
      },

      async setEmailOptIn(optIn) {
        if (!client) return 'Not signed in.';
        try {
          await account.setEmailOptIn(client, optIn, EMAIL_OPT_IN.version);
          await refreshProfile();
          return null;
        } catch (e) {
          return err(e);
        }
      },

      async acceptCurrentTerms() {
        if (!client) return 'Not signed in.';
        try {
          await account.acceptTerms(client, TERMS_VERSION);
          await refreshProfile();
          return null;
        } catch (e) {
          return err(e);
        }
      },

      async signOut(keepLocal) {
        // Upload anything still waiting, but don't hang if offline.
        await Promise.race([syncNow(), new Promise((r) => setTimeout(r, 5000))]);
        // 'local': log out this device only, not the person's other devices.
        if (client) await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
        await (keepLocal ? releaseLocalAccountData() : clearLocalAccountData());
        await updateSettings({ mode: 'guest' });
      },

      async deleteAccount(keepLocal) {
        if (!client) return 'Not signed in.';
        try {
          await account.deleteMyAccount(client);
          await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
          await (keepLocal ? releaseLocalAccountData() : clearLocalAccountData());
          await updateSettings({ mode: 'guest' });
          return null;
        } catch (e) {
          return err(e);
        }
      },

      syncNow,
    };
  }, [status, user, profile, client, prepare, refreshProfile, syncNow]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
