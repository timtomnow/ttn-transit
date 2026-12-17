import { Link, useNavigate } from 'react-router-dom';
import { LogIn, UserRound } from 'lucide-react';
import { Logo } from '@/components/layout/Logo';
import { updateSettings } from '@/db/repo';
import { useAuth } from '@/app/auth';

export function Welcome() {
  const navigate = useNavigate();
  const { status } = useAuth();

  async function continueAsGuest() {
    await updateSettings({ mode: 'guest' });
    navigate('/', { replace: true });
  }

  return (
    <div
      className="flex min-h-full flex-col items-center justify-center bg-ink-50 px-6 py-12 text-ink-900 dark:bg-ink-950 dark:text-ink-50"
      style={{ paddingTop: 'calc(var(--safe-top) + 3rem)' }}
    >
      <div className="w-full max-w-sm text-center">
        <Logo height={56} className="mx-auto text-accent" />
        <p className="mt-4 text-ink-600 dark:text-ink-400">
          Nanaimo buses: live positions, arrival times and your saved trips.
        </p>

        <div className="mt-10 space-y-3">
          <button className="btn-primary w-full py-3 text-base" onClick={continueAsGuest}>
            <UserRound size={18} /> Continue as guest
          </button>
          {status !== 'unconfigured' && (
            <button className="btn-secondary w-full py-3 text-base" onClick={() => navigate('/login')}>
              <LogIn size={18} /> Log in or create an account
            </button>
          )}
        </div>

        <p className="mt-6 text-xs text-ink-500 dark:text-ink-400">
          As a guest, your trips and settings are saved only on this device.
          {status !== 'unconfigured' && ' An account (just an email address) keeps them in sync across your devices.'}
        </p>
        <p className="mt-3 text-xs text-ink-500 dark:text-ink-400">
          Anonymous usage counts help improve Nansit. No personal info. Turn off in Settings.{' '}
          <Link className="underline" to="/privacy">
            Privacy
          </Link>
        </p>
      </div>
    </div>
  );
}
