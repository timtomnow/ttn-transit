// Runs in the background for the whole app (Phase 10):
//   * keeps settings.mode in step with the login state
//   * on a first login on this device, asks "bring my trips into my account?"
//   * syncs: on start, when the app comes back to the foreground or back
//     online, every few minutes while visible, and shortly after a change
//   * asks signed-in users to accept updated Terms / Privacy
// Renders nothing except those two questions.

import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Dialog } from '@/components/ui/Dialog';
import { useAuth } from './auth';
import { releaseLocalAccountData, updateSettings, useOutboxCount, useSettings, useSyncState } from '@/db/repo';
import { adoptionNeedsQuestion, adoptLocalData, needsAdoption } from '@/db/sync';
import { supabaseRemote } from '@/lib/supabase/remote';
import { TERMS_VERSION } from '@/lib/legal';

const SYNC_EVERY_MS = 5 * 60_000;
const AFTER_CHANGE_MS = 1500;

export function AccountSync() {
  const auth = useAuth();
  const { status, user, client, profile, syncNow } = auth;
  const settings = useSettings();
  const syncState = useSyncState();
  const outbox = useOutboxCount();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [termsError, setTermsError] = useState<string | null>(null);
  const { pathname } = useLocation();

  const mode = settings?.mode;
  const uid = user?.id;
  const linked = !!uid && syncState?.ownerId === uid;

  // Mode follows the login: signed in → 'account'. Signed out while still
  // 'account' (session expired, or ended elsewhere) → guest, keeping the
  // trips here as guest data. Before a mode is chosen, Welcome decides.
  useEffect(() => {
    if (status === 'signedIn' && mode !== 'account') void updateSettings({ mode: 'account' });
    if ((status === 'signedOut' || status === 'unconfigured') && mode === 'account') {
      void releaseLocalAccountData().then(() => updateSettings({ mode: 'guest' }));
    }
  }, [status, mode]);

  // First login on this device: link the data here to the account.
  useEffect(() => {
    if (!client || !uid || !syncState || linked) return;
    let cancelled = false;
    void (async () => {
      if (!(await needsAdoption(uid)) || cancelled) return;
      const question = await adoptionNeedsQuestion();
      if (cancelled) return;
      if (question) setAsk(true);
      else await adoptLocalData(supabaseRemote(client, uid), uid, true);
    })();
    return () => {
      cancelled = true;
    };
  }, [client, uid, syncState, linked]);

  // Sync triggers.
  useEffect(() => {
    if (!linked) return;
    const run = () => {
      if (document.visibilityState === 'visible') void syncNow();
    };
    run();
    const timer = setInterval(run, SYNC_EVERY_MS);
    document.addEventListener('visibilitychange', run);
    window.addEventListener('online', run);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', run);
      window.removeEventListener('online', run);
    };
  }, [linked, syncNow]);

  useEffect(() => {
    if (!linked || !outbox) return;
    const t = setTimeout(() => void syncNow(), AFTER_CHANGE_MS);
    return () => clearTimeout(t);
  }, [linked, outbox, syncNow]);

  async function decide(bringIn: boolean) {
    if (!client || !uid) return;
    setBusy(true);
    try {
      await adoptLocalData(supabaseRemote(client, uid), uid, bringIn);
      setAsk(false);
    } finally {
      setBusy(false);
    }
  }

  if (status !== 'signedIn') return null;

  if (ask) {
    return (
      <Dialog title="Bring your trips into your account?">
        <p className="text-sm text-ink-600 dark:text-ink-300">
          This device has saved trips or favourite routes from before you logged in. Add them to your account so
          they appear on your other devices too?
        </p>
        <div className="flex flex-col gap-2">
          <button className="btn-primary py-2.5" disabled={busy} onClick={() => void decide(true)}>
            Bring them in
          </button>
          <button className="btn-secondary py-2.5" disabled={busy} onClick={() => void decide(false)}>
            No, remove them from this device
          </button>
        </div>
      </Dialog>
    );
  }

  // Not over the Terms / Privacy pages themselves, so they can be read.
  const readingTerms = pathname === '/terms' || pathname === '/privacy';
  if (profile && profile.termsVersion !== TERMS_VERSION && !readingTerms) {
    return (
      <Dialog title="We’ve updated our terms">
        <p className="text-sm text-ink-600 dark:text-ink-300">
          Please read the updated{' '}
          <Link className="text-accent underline" to="/terms">
            Terms of Use
          </Link>{' '}
          and{' '}
          <Link className="text-accent underline" to="/privacy">
            Privacy Policy
          </Link>{' '}
          to keep using your account.
        </p>
        {termsError && <p className="text-sm text-red-600 dark:text-red-400">{termsError}</p>}
        <div className="flex flex-col gap-2">
          <button
            className="btn-primary py-2.5"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setTermsError(await auth.acceptCurrentTerms());
              setBusy(false);
            }}
          >
            I agree
          </button>
          <button className="btn-secondary py-2.5" disabled={busy} onClick={() => void auth.signOut(true)}>
            Log out (keep my trips on this device)
          </button>
        </div>
      </Dialog>
    );
  }

  return null;
}
