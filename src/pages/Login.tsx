import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Mail } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { BackLink } from '@/components/ui/BackLink';
import { useAuth } from '@/app/auth';
import { EMAIL_OPT_IN, MIN_PASSWORD } from '@/lib/legal';

type Tab = 'login' | 'signup';
type Method = 'password' | 'code';

/**
 * /login (?tab=signup): log in or create an account, with a password or an
 * emailed one-time code. Typing the code into the app (rather than tapping a
 * link) keeps an installed PWA signed in.
 */
export function Login() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'signup' ? 'signup' : 'login';
  const [method, setMethod] = useState<Method>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [agree, setAgree] = useState(false);
  const [optIn, setOptIn] = useState(false); // CASL: never pre-ticked
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { prepare, status } = auth;
  useEffect(() => prepare(), [prepare]);
  useEffect(() => {
    if (status === 'signedIn') navigate('/', { replace: true });
  }, [status, navigate]);

  if (status === 'unconfigured') {
    return (
      <div className="space-y-4">
        <BackLink fallback="/welcome" label="Back" />
        <PageHeader title="Log in" />
        <p className="text-sm text-ink-600 dark:text-ink-400">Accounts aren’t available in this version of Nansit.</p>
      </div>
    );
  }

  const switchTab = (next: Tab) => {
    setError(null);
    setCodeSentTo(null);
    setParams(next === 'signup' ? { tab: 'signup' } : {}, { replace: true });
  };

  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    try {
      setError(await fn());
    } finally {
      setBusy(false);
    }
  };

  const cleanEmail = email.trim();
  const passwordOk = method === 'code' || password.length >= (tab === 'signup' ? MIN_PASSWORD : 1);
  const canSubmit = !busy && /.+@.+\..+/.test(cleanEmail) && passwordOk && (tab === 'login' || agree);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    void run(async () => {
      if (method === 'code') {
        const err = await auth.sendCode(cleanEmail, tab === 'signup' ? { emailOptIn: optIn } : undefined);
        if (!err) setCodeSentTo(cleanEmail);
        return err;
      }
      if (tab === 'login') return auth.signInWithPassword(cleanEmail, password);
      const { error: err, needsCode } = await auth.signUpWithPassword(cleanEmail, password, optIn);
      if (!err && needsCode) setCodeSentTo(cleanEmail);
      return err;
    });
  };

  const verify = (e: FormEvent) => {
    e.preventDefault();
    if (!codeSentTo || code.trim().length < 6) return;
    void run(() => auth.verifyCode(codeSentTo, code));
  };

  if (codeSentTo) {
    return (
      <div className="mx-auto max-w-sm space-y-5">
        <PageHeader title="Check your email" />
        <p className="text-sm text-ink-600 dark:text-ink-400">
          We sent a code to <strong className="text-ink-900 dark:text-ink-50">{codeSentTo}</strong>. Type it here.
          (If you don’t see it, check your spam folder.
          {tab === 'login' && ' If that email has no account yet, nothing is sent.'})
        </p>
        <form onSubmit={verify} className="space-y-3">
          <label className="block space-y-1">
            <span className="label">Code</span>
            <input
              className="input text-center text-lg tracking-[0.3em]"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={10}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              autoFocus
            />
          </label>
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <button className="btn-primary w-full py-2.5" disabled={busy || code.trim().length < 6}>
            Continue
          </button>
        </form>
        <button
          type="button"
          className="btn-ghost w-full"
          onClick={() => {
            setCodeSentTo(null);
            setCode('');
            setError(null);
          }}
        >
          Use a different email
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-sm space-y-5">
      <BackLink fallback="/welcome" label="Back" />
      <PageHeader title={tab === 'login' ? 'Log in' : 'Create account'} />

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-ink-100 p-1 dark:bg-ink-800" role="tablist">
        {(['login', 'signup'] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={`rounded-lg py-2 text-sm font-medium ${tab === t ? 'bg-white shadow-sm dark:bg-ink-900' : 'text-ink-500 dark:text-ink-400'}`}
            onClick={() => switchTab(t)}
          >
            {t === 'login' ? 'Log in' : 'Create account'}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="space-y-4">
        <label className="block space-y-1">
          <span className="label">Email</span>
          <input
            className="input"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>

        {method === 'password' && (
          <label className="block space-y-1">
            <span className="label">Password</span>
            <input
              className="input"
              type="password"
              autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
              minLength={tab === 'signup' ? MIN_PASSWORD : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {tab === 'signup' && (
              <span className="block text-xs text-ink-500 dark:text-ink-400">At least {MIN_PASSWORD} characters.</span>
            )}
          </label>
        )}

        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-accent"
          onClick={() => {
            setMethod(method === 'password' ? 'code' : 'password');
            setError(null);
          }}
        >
          {method === 'password' ? (
            <>
              <Mail size={15} /> {tab === 'login' ? 'Email me a code instead' : 'No password: email me a code instead'}
            </>
          ) : (
            'Use a password instead'
          )}
        </button>

        {tab === 'signup' && (
          <div className="space-y-3 rounded-xl border border-ink-200 p-3 text-sm dark:border-ink-800">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-accent"
                checked={agree}
                onChange={(e) => setAgree(e.target.checked)}
                required
              />
              <span>
                I agree to the{' '}
                <Link className="text-accent underline" to="/terms">
                  Terms of Use
                </Link>{' '}
                and{' '}
                <Link className="text-accent underline" to="/privacy">
                  Privacy Policy
                </Link>
                . <span className="text-ink-500 dark:text-ink-400">(required)</span>
              </span>
            </label>
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-accent"
                checked={optIn}
                onChange={(e) => setOptIn(e.target.checked)}
              />
              <span>
                {EMAIL_OPT_IN.text} <span className="text-ink-500 dark:text-ink-400">(optional)</span>
              </span>
            </label>
          </div>
        )}

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        <button className="btn-primary w-full py-2.5" disabled={!canSubmit}>
          {method === 'code' ? 'Email me a code' : tab === 'login' ? 'Log in' : 'Create account'}
        </button>
      </form>

      {tab === 'login' && method === 'password' && (
        <p className="text-xs text-ink-500 dark:text-ink-400">
          Forgot your password? Choose “Email me a code” to log in, then set a new password in Settings.
        </p>
      )}
      <p className="text-xs text-ink-500 dark:text-ink-400">
        An account only stores your email address and syncs your trips and favourite routes between devices.
        Nansit works fully without one.
      </p>
    </div>
  );
}
