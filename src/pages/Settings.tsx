import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { BarChart3, BookOpen, Check, ChevronRight, Github, LayoutGrid, Mail, Monitor, Moon, Sun } from 'lucide-react';
import { useDataMeta } from '@/data/hooks';
import { formatYmd } from '@/lib/time';
import { OSM_ATTRIBUTION } from '@/lib/map/styles';
import { AccountSection } from '@/components/account/AccountSection';
import { useAuth } from '@/app/auth';
import { clearUsageQueue, updateUsageState, useAdminDevice } from '@/db/usage';
import { usageBlockedReason } from '@/lib/analytics';
import { CONTACT_EMAIL, OWNER, PORTFOLIO_URL, REPO_URL } from '@/lib/legal';
import { PageHeader } from '@/components/ui/PageHeader';
import { useTheme, type ThemePref } from '@/app/theme';
import { ACCENT_PRESETS, applyAccent } from '@/lib/accent';
import { updateSettings, useSettings } from '@/db/repo';
import type { PollSeconds } from '@/types';

const THEMES: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

const POLL_OPTIONS: PollSeconds[] = [15, 30, 60];

export function Settings() {
  const { pref, setPref } = useTheme();
  const settings = useSettings();

  function pickAccent(hex: string) {
    applyAccent(hex);
    void updateSettings({ accentColor: hex });
  }

  return (
    <div className="space-y-8">
      <PageHeader title="Settings" />

      <section className="space-y-3">
        <h2 className="label">Account</h2>
        <AccountSection />
      </section>

      <section className="space-y-3">
        <h2 className="label">Theme</h2>
        <div className="flex flex-wrap gap-2">
          {THEMES.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              className={`chip px-4 py-2 text-sm ${pref === value ? 'chip-active' : ''}`}
              onClick={() => setPref(value)}
              aria-pressed={pref === value}
            >
              <Icon size={16} /> {label}
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="label">Accent colour</h2>
        <div className="flex flex-wrap gap-3">
          {ACCENT_PRESETS.map(({ name, hex }) => {
            const active = settings?.accentColor.toLowerCase() === hex.toLowerCase();
            return (
              <button
                key={hex}
                className="flex h-10 w-10 items-center justify-center rounded-full text-white ring-offset-2 ring-offset-ink-50 transition active:scale-95 dark:ring-offset-ink-950"
                style={{ backgroundColor: hex, boxShadow: active ? `0 0 0 2px ${hex}` : undefined }}
                onClick={() => pickAccent(hex)}
                aria-label={name}
                aria-pressed={active}
                title={name}
              >
                {active && <Check size={18} />}
              </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="label">Live update interval</h2>
        <div className="flex flex-wrap gap-2">
          {POLL_OPTIONS.map((s) => (
            <button
              key={s}
              className={`chip px-4 py-2 text-sm ${settings?.pollSeconds === s ? 'chip-active' : ''}`}
              onClick={() => void updateSettings({ pollSeconds: s })}
              aria-pressed={settings?.pollSeconds === s}
            >
              {s} s
            </button>
          ))}
        </div>
        <p className="text-xs text-ink-500 dark:text-ink-400">
          How often live bus data refreshes while a route or trip is open. Longer saves battery.
        </p>
      </section>

      <UsageSection />

      <section className="space-y-3">
        <h2 className="label">About</h2>
        <AboutCard />
        <Link to="/help" className="card flex items-center gap-3 p-4">
          <BookOpen size={18} className="text-ink-500" />
          <span className="flex-1 font-medium">Help &amp; guides</span>
          <ChevronRight size={18} className="text-ink-400" />
        </Link>
        <CreditsCard />
      </section>
    </div>
  );
}

/** Settings → Privacy: the anonymous-counts switch, plus admin-only bits. */
function UsageSection() {
  const settings = useSettings();
  const { profile } = useAuth();
  const adminDevice = useAdminDevice();
  const [blocked, setBlocked] = useState<Awaited<ReturnType<typeof usageBlockedReason>>>(null);
  const on = settings?.shareUsage !== false;
  useEffect(() => {
    void usageBlockedReason().then(setBlocked);
  }, [on]);

  return (
    <section className="space-y-3">
      <h2 className="label">Privacy</h2>
      <div className="card space-y-3 p-4">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-accent"
            checked={on && blocked !== 'browser'}
            disabled={blocked === 'browser'}
            onChange={async (e) => {
              await updateSettings({ shareUsage: e.target.checked });
              if (!e.target.checked) await clearUsageQueue();
            }}
          />
          <span className="text-sm">
            <span className="font-medium">Share anonymous usage counts</span>
            <span className="mt-0.5 block text-ink-500 dark:text-ink-400">
              Counts like “a trip was created” or “route 5 was viewed” help improve Nansit. No personal info, no stops,
              no location, nothing that identifies you or this device.{' '}
              <Link className="text-accent underline" to="/privacy">
                What’s counted
              </Link>
            </span>
            {blocked === 'browser' && (
              <span className="mt-1 block text-ink-500 dark:text-ink-400">
                Off: your browser asks sites not to track you, so nothing is counted.
              </span>
            )}
            {blocked === 'build' && (
              <span className="mt-1 block text-ink-500 dark:text-ink-400">Nothing is counted in this version.</span>
            )}
          </span>
        </label>
        {adminDevice && (
          <div className="border-t border-ink-100 pt-3 text-sm dark:border-ink-800">
            <p className="text-ink-600 dark:text-ink-300">
              This device is marked as the admin’s: its counts are labelled as testing.
            </p>
            <button className="mt-1 text-sm font-medium text-accent" onClick={() => void updateUsageState({ adminDevice: false })}>
              Unmark this device
            </button>
          </div>
        )}
      </div>
      {profile?.isAdmin && (
        <Link to="/admin" className="card flex items-center gap-3 p-4">
          <BarChart3 size={18} className="text-ink-500" />
          <span className="flex-1 font-medium">Admin dashboard</span>
          <ChevronRight size={18} className="text-ink-400" />
        </Link>
      )}
    </section>
  );
}

const linkClass =
  'inline-flex items-center gap-2 text-sm font-medium text-ink-700 hover:text-ink-900 dark:text-ink-300 dark:hover:text-ink-50';

/** Same shape as ttn-list's Settings → About card. */
function AboutCard() {
  return (
    <div className="card p-5">
      <div className="text-base font-semibold">Nansit</div>
      <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
        Nanaimo buses at a glance: live bus positions, next-bus times to your stop, and saved trips with “5 or 15,
        whichever comes first” routes.
      </p>
      <div className="mt-4 flex flex-col items-start gap-3">
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
          <Github size={16} />
          github.com/timtomnow/ttn-transit
        </a>
        <a href={PORTFOLIO_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
          <LayoutGrid size={16} />
          Check out my other apps on the portfolio site →
        </a>
        <a href={`mailto:${CONTACT_EMAIL}`} className={linkClass}>
          <Mail size={16} />
          {CONTACT_EMAIL}
        </a>
      </div>
      <div className="mt-4 border-t border-ink-100 pt-3 text-xs text-ink-500 dark:border-ink-800 dark:text-ink-400">
        © {new Date().getFullYear()} {OWNER} · v{__APP_VERSION__} · not affiliated with BC Transit
      </div>
    </div>
  );
}

const creditLink = 'text-accent underline';

/**
 * Data sources, credits and schedule coverage. BC Transit's terms ask for the
 * attribution + "as is" disclaimer, and the map credits must stay visible.
 */
function CreditsCard() {
  const { data: meta, error } = useDataMeta();
  return (
    <div className="card space-y-3 p-4 text-sm leading-relaxed">
      <p className="font-medium">Data &amp; credits</p>
      <p className="text-ink-600 dark:text-ink-400">
        Transit data provided by <strong>BC Transit</strong> under the{' '}
        <a className={creditLink} href="https://www.bctransit.com/open-data/terms-of-use/" target="_blank" rel="noreferrer">
          BC Transit Open Data Terms of Use
        </a>
        . The data is provided “as is” and may not reflect real-time conditions. Not affiliated with or endorsed by BC
        Transit.
      </p>
      <p className="text-ink-600 dark:text-ink-400">
        Maps: {OSM_ATTRIBUTION} (
        <a className={creditLink} href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          licence
        </a>
        ). Map tiles from{' '}
        <a className={creditLink} href="https://openfreemap.org" target="_blank" rel="noreferrer">
          OpenFreeMap
        </a>
        . Place and street names for search: © OpenStreetMap contributors, under the{' '}
        <a className={creditLink} href="https://opendatacommons.org/licenses/odbl/" target="_blank" rel="noreferrer">
          ODbL
        </a>
        .
      </p>
      <div className="border-t border-ink-100 pt-3 dark:border-ink-800">
        <p className="font-medium">Schedule data</p>
        {error ? (
          <p className="text-red-600 dark:text-red-400">Schedule data unavailable: {error.message}</p>
        ) : meta ? (
          <>
            <p className="text-ink-600 dark:text-ink-400">
              Covers {formatYmd(meta.feedStart)} – {formatYmd(meta.feedEnd)} · {meta.counts.routes} routes ·{' '}
              {meta.counts.stops} stops
            </p>
            <p className="text-xs text-ink-500 dark:text-ink-400">
              Updated {new Date(meta.builtAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}
              {meta.source === 'sample' && ' · sample data'}
            </p>
          </>
        ) : (
          <p className="text-ink-500 dark:text-ink-400">Loading…</p>
        )}
      </div>
    </div>
  );
}
