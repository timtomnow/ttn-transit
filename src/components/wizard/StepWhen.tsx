import { Clock, Zap } from 'lucide-react';
import { WEEKDAYS_MON_FRI, type TripDraft } from '@/lib/trip';

const DAYS: [number, string][] = [
  [1, 'Mon'],
  [2, 'Tue'],
  [3, 'Wed'],
  [4, 'Thu'],
  [5, 'Fri'],
  [6, 'Sat'],
  [0, 'Sun'],
];
const PRESETS: [string, number[]][] = [
  ['Weekdays', WEEKDAYS_MON_FRI],
  ['Weekends', [0, 6]],
  ['Every day', [0, 1, 2, 3, 4, 5, 6]],
];

/** Step 3: "Now" (the next buses whenever you open it) or a set time on chosen days. */
export function StepWhen({
  draft,
  onChange,
  problems,
}: {
  draft: TripDraft;
  onChange: (patch: Partial<TripDraft>) => void;
  problems: string[];
}) {
  const option = (kind: TripDraft['when'], Icon: typeof Clock, title: string, text: string) => {
    const on = draft.when === kind;
    return (
      <button
        type="button"
        role="radio"
        aria-checked={on}
        onClick={() => onChange({ when: kind })}
        className={`card flex w-full items-start gap-3 p-4 text-left transition ${on ? 'border-accent ring-2 ring-accent/30 dark:border-accent' : ''}`}
      >
        <Icon size={20} className={on ? 'text-accent' : 'text-ink-400'} />
        <span>
          <span className="block font-semibold">{title}</span>
          <span className="block text-sm text-ink-600 dark:text-ink-400">{text}</span>
        </span>
      </button>
    );
  };

  const sortedDays = (d: number[]) => [...new Set(d)].sort();
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">When do you take it?</h2>
      <div className="space-y-2" role="radiogroup" aria-label="When">
        {option('now', Zap, 'Now', 'Show the next buses whenever you open the trip.')}
        {option('fixed', Clock, 'At a set time', 'Show the buses around a time you choose, e.g. 8:15 am on weekdays.')}
      </div>

      {draft.when === 'fixed' && (
        <div className="card space-y-4 p-4">
          <label className="block">
            <span className="label mb-1">Time</span>
            <input
              type="time"
              className="input w-40 text-base"
              value={draft.time}
              onChange={(e) => e.target.value && onChange({ time: e.target.value })}
            />
          </label>
          <div>
            <span className="label mb-2">Days</span>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map(([d, label]) => {
                const on = draft.days.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onChange({ days: sortedDays(on ? draft.days.filter((x) => x !== d) : [...draft.days, d]) })}
                    className={`chip h-9 min-w-[3rem] justify-center text-sm ${on ? 'chip-active' : ''}`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap gap-3 text-sm">
              {PRESETS.map(([label, days]) => (
                <button key={label} type="button" className="text-accent underline" onClick={() => onChange({ days })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {problems.map((p) => (
            <p key={p} className="text-sm text-red-600 dark:text-red-400">
              {p}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
