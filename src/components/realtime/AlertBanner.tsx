import { useState } from 'react';
import { AlertTriangle, ChevronDown } from 'lucide-react';
import type { RtAlert } from '@/data/realtimeTypes';
import { alertTitle } from '@/lib/realtime';

/** Service alerts, collapsed to titles; tap one to read the full text. */
export function AlertBanner({ alerts }: { alerts: RtAlert[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!alerts.length) return null;
  return (
    <ul className="space-y-2">
      {alerts.map((a) => {
        const expanded = open === a.id;
        const severe = a.severity === 'SEVERE';
        return (
          <li
            key={a.id}
            className={`rounded-xl border px-3 py-2 text-sm ${
              severe
                ? 'border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/40'
                : 'border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40'
            }`}
          >
            <button
              className="flex w-full items-center gap-2 text-left font-medium"
              onClick={() => setOpen(expanded ? null : a.id)}
              aria-expanded={expanded}
            >
              <AlertTriangle size={16} className={severe ? 'text-red-600' : 'text-amber-600'} />
              <span className="flex-1">{alertTitle(a)}</span>
              {a.description && (
                <ChevronDown size={16} className={`shrink-0 transition ${expanded ? 'rotate-180' : ''}`} />
              )}
            </button>
            {expanded && a.description && (
              <p className="mt-2 whitespace-pre-line text-ink-700 dark:text-ink-300">{a.description}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
