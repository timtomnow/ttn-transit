import { Link } from 'react-router-dom';
import { Check, ChevronRight, Github, Info, LayoutGrid, Mail, Monitor, Moon, Sun } from 'lucide-react';
import { AccountSection } from '@/components/account/AccountSection';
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

      <section className="space-y-3">
        <h2 className="label">About</h2>
        <AboutCard />
        <Link to="/about" className="card flex items-center gap-3 p-4">
          <Info size={18} className="text-ink-500" />
          <span className="flex-1 font-medium">Data sources, credits &amp; schedule coverage</span>
          <ChevronRight size={18} className="text-ink-400" />
        </Link>
      </section>
    </div>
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
      <div className="mt-4 border-t border-ink-100 pt-3 text-xs text-ink-400 dark:border-ink-800 dark:text-ink-500">
        © {new Date().getFullYear()} {OWNER} · v{__APP_VERSION__} · not affiliated with BC Transit
      </div>
    </div>
  );
}
