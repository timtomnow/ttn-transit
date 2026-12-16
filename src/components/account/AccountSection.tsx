import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Cloud, CloudOff, LogIn, RefreshCw } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { Dialog } from '@/components/ui/Dialog';
import { useOutboxCount, useSyncState } from '@/db/repo';
import { useSyncStatus } from '@/db/sync';
import { useNow } from '@/hooks/useRealtime';
import { formatAge } from '@/lib/format';
import { EMAIL_OPT_IN, MIN_PASSWORD } from '@/lib/legal';

/** Settings → Account: guest notice + log in, or the signed-in account controls. */
export function AccountSection() {
  const auth = useAuth();

  if (auth.status === 'loading') {
    return <div className="card p-4 text-sm text-ink-500 dark:text-ink-400">Checking your account…</div>;
  }

  if (auth.status !== 'signedIn' || !auth.user) {
    return (
      <div className="card space-y-3 p-4">
        <div>
          <p className="font-medium">Guest mode</p>
          <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
            Your trips and settings are saved only on this device.
            {auth.status !== 'unconfigured' && ' Log in to keep them in sync across your devices.'}
          </p>
        </div>
        {auth.status === 'signedOut' && (
          <Link to="/login" className="btn-primary">
            <LogIn size={16} /> Log in or create an account
          </Link>
        )}
      </div>
    );
  }

  return <SignedIn email={auth.user.email} />;
}

function SignedIn({ email }: { email: string }) {
  const auth = useAuth();
  const [dialog, setDialog] = useState<'logout' | 'delete' | null>(null);
  const [optInError, setOptInError] = useState<string | null>(null);
  const [optInBusy, setOptInBusy] = useState(false);

  return (
    <div className="card divide-y divide-ink-100 dark:divide-ink-800">
      <div className="space-y-1 p-4">
        <p className="text-xs text-ink-500 dark:text-ink-400">Logged in as</p>
        <p className="break-all font-medium">{email}</p>
        <SyncLine />
      </div>

      <div className="space-y-1 p-4">
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-accent"
            checked={auth.profile?.emailOptIn ?? false}
            disabled={!auth.profile || optInBusy}
            onChange={async (e) => {
              setOptInBusy(true);
              setOptInError(await auth.setEmailOptIn(e.target.checked));
              setOptInBusy(false);
            }}
          />
          <span>{EMAIL_OPT_IN.text}</span>
        </label>
        {auth.profile === null && (
          <p className="text-xs text-red-600 dark:text-red-400">Couldn’t load your account details.</p>
        )}
        {optInError && <p className="text-xs text-red-600 dark:text-red-400">{optInError}</p>}
      </div>

      <ChangePassword />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4 text-sm">
        <Link className="text-accent underline" to="/terms">
          Terms of Use
        </Link>
        <Link className="text-accent underline" to="/privacy">
          Privacy Policy
        </Link>
      </div>

      <div className="flex flex-wrap gap-2 p-4">
        <button className="btn-secondary" onClick={() => setDialog('logout')}>
          Log out
        </button>
        <button className="btn-ghost text-red-600 dark:text-red-400" onClick={() => setDialog('delete')}>
          Delete my account
        </button>
      </div>

      {dialog === 'logout' && <LogOutDialog onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

function SyncLine() {
  const auth = useAuth();
  const status = useSyncStatus();
  const state = useSyncState();
  const waiting = useOutboxCount() ?? 0;
  const now = useNow(0, 15_000);
  const last = state?.lastSyncedAt;

  let text: string;
  let Icon = Cloud;
  if (status.phase === 'syncing') text = 'Syncing…';
  else if (status.phase === 'error') {
    Icon = CloudOff;
    text = navigator.onLine ? 'Couldn’t sync. Will try again.' : 'Offline. Changes will sync when you’re back online.';
  } else if (waiting > 0) text = `${waiting} change${waiting === 1 ? '' : 's'} waiting to sync`;
  else if (last) {
    const sec = Math.max(0, Math.round((now - last) / 1000));
    text = sec < 60 ? 'Synced just now' : `Synced ${formatAge(sec)}`;
  }
  else text = 'Not synced yet';

  return (
    <div className="flex items-center gap-2 pt-1 text-sm text-ink-500 dark:text-ink-400">
      <Icon size={15} />
      <span className="flex-1">{text}</span>
      <button
        className="btn-ghost -my-1 px-2 py-1 text-xs"
        disabled={status.phase === 'syncing'}
        onClick={() => void auth.syncNow()}
      >
        <RefreshCw size={13} /> Sync now
      </button>
    </div>
  );
}

function ChangePassword() {
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pw.length < MIN_PASSWORD) return;
    setBusy(true);
    const error = await auth.changePassword(pw);
    setBusy(false);
    setMsg(error ? { ok: false, text: error } : { ok: true, text: 'Password changed.' });
    if (!error) {
      setPw('');
      setOpen(false);
    }
  };

  return (
    <div className="space-y-3 p-4">
      {!open ? (
        <button className="text-sm font-medium text-accent" onClick={() => {
            setOpen(true);
            setMsg(null);
          }}>
          Change or set password
        </button>
      ) : (
        <form onSubmit={submit} className="space-y-2">
          <label className="block space-y-1">
            <span className="label">New password</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              minLength={MIN_PASSWORD}
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              autoFocus
            />
            <span className="block text-xs text-ink-500 dark:text-ink-400">At least {MIN_PASSWORD} characters.</span>
          </label>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button className="btn-primary" disabled={busy || pw.length < MIN_PASSWORD}>
              Save password
            </button>
          </div>
        </form>
      )}
      {msg && <p className={`text-sm ${msg.ok ? 'text-ink-600 dark:text-ink-300' : 'text-red-600 dark:text-red-400'}`}>{msg.text}</p>}
    </div>
  );
}

/** "Keep my trips on this device" / "Remove them" choice, shared by log out and delete. */
function KeepChoice({ keep, onChange }: { keep: boolean; onChange: (keep: boolean) => void }) {
  return (
    <fieldset className="space-y-2 text-sm">
      <legend className="mb-1 text-ink-600 dark:text-ink-300">Your trips and favourite routes on this device:</legend>
      <label className="flex items-start gap-3">
        <input type="radio" className="mt-0.5 accent-accent" checked={keep} onChange={() => onChange(true)} />
        <span>Keep them here (as guest data)</span>
      </label>
      <label className="flex items-start gap-3">
        <input type="radio" className="mt-0.5 accent-accent" checked={!keep} onChange={() => onChange(false)} />
        <span>Remove them from this device</span>
      </label>
    </fieldset>
  );
}

function LogOutDialog({ onClose }: { onClose: () => void }) {
  const auth = useAuth();
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Log out?" onClose={busy ? undefined : onClose}>
      <p className="text-sm text-ink-600 dark:text-ink-300">
        Your account keeps everything that has synced. You can log back in any time.
      </p>
      <KeepChoice keep={keep} onChange={setKeep} />
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn-primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await auth.signOut(keep);
          }}
        >
          {busy ? 'Logging out…' : 'Log out'}
        </button>
      </div>
    </Dialog>
  );
}

function DeleteDialog({ onClose }: { onClose: () => void }) {
  const auth = useAuth();
  const [keep, setKeep] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog title="Delete your account?" onClose={busy ? undefined : onClose}>
      <p className="text-sm text-ink-600 dark:text-ink-300">
        This permanently deletes your account, your email address and everything synced to it, on every device.
        It can’t be undone.
      </p>
      <KeepChoice keep={keep} onChange={setKeep} />
      <label className="block space-y-1 text-sm">
        <span>
          Type <strong>DELETE</strong> to confirm
        </span>
        <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoCapitalize="characters" />
      </label>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn-danger"
          disabled={busy || confirm.trim().toUpperCase() !== 'DELETE'}
          onClick={async () => {
            setBusy(true);
            const err = await auth.deleteAccount(keep);
            if (err) {
              setError(err);
              setBusy(false);
            }
          }}
        >
          {busy ? 'Deleting…' : 'Delete account'}
        </button>
      </div>
    </Dialog>
  );
}
