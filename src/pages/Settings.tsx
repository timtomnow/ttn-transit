import { Link } from 'react-router-dom';
import { Check, ChevronRight, Info, Monitor, Moon, Sun } from 'lucide-react';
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
        <div className="card p-4">
          <p className="font-medium">Guest mode</p>
          <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
            Your trips and settings are saved only on this device. Logging in to sync across
            devices is coming later.
          </p>
        </div>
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

      <section className="md:hidden">
        <Link to="/about" className="card flex items-center gap-3 p-4">
          <Info size={18} className="text-ink-500" />
          <span className="flex-1 font-medium">About Nansit</span>
          <ChevronRight size={18} className="text-ink-400" />
        </Link>
      </section>
    </div>
  );
}
