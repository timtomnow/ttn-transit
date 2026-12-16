import { Radio, WifiOff } from 'lucide-react';
import type { RtStatus } from '@/lib/realtime';
import { formatAge } from '@/lib/format';

/** One line saying how fresh the live data is, and what happens when it isn't. */
export function DataAge({ status, ageSec, mock }: { status: RtStatus; ageSec?: number; mock?: boolean }) {
  const age = ageSec !== undefined ? ` · updated ${formatAge(ageSec)}` : '';
  const text: Record<RtStatus, string> = {
    disabled: 'Live data not set up: showing scheduled times',
    loading: 'Connecting to live data…',
    live: `Live${age}`,
    stale: `Live data delayed${age}`,
    offline: 'Live data unavailable: showing scheduled times',
  };
  const ok = status === 'live' || status === 'loading';
  return (
    <p
      className={`flex items-center gap-1.5 text-xs ${
        ok ? 'text-ink-500 dark:text-ink-400' : 'text-amber-700 dark:text-amber-400'
      }`}
      role="status"
    >
      {status === 'offline' || status === 'disabled' ? <WifiOff size={13} /> : <Radio size={13} />}
      {text[status]}
      {mock && ' · sample data'}
    </p>
  );
}
