import { Radio, WifiOff } from 'lucide-react';
import type { RtStatus } from '@/lib/realtime';
import { formatAge } from '@/lib/format';
import { useOnline } from '@/hooks/useOnline';

/**
 * How fresh the live data is, and what happens when it isn't. When live data
 * is gone (no network, or the live feed can't be reached) it becomes a clear
 * banner: every time on the screen is then a scheduled time.
 */
export function DataAge({ status, ageSec, mock }: { status: RtStatus; ageSec?: number; mock?: boolean }) {
  const online = useOnline();
  if (!online || status === 'offline') {
    return (
      <div
        className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
        role="status"
      >
        <WifiOff size={16} className="mt-0.5 shrink-0" aria-hidden />
        <span>
          <strong className="font-semibold">{online ? 'Live data unavailable' : 'You’re offline'}:</strong> showing
          scheduled times only.{' '}
          {online ? 'Live buses come back as soon as the feed does.' : 'Live buses come back when you reconnect.'}
        </span>
      </div>
    );
  }
  const age = ageSec !== undefined ? ` · updated ${formatAge(ageSec)}` : '';
  const text: Record<Exclude<RtStatus, 'offline'>, string> = {
    disabled: 'Live data not set up: showing scheduled times',
    loading: 'Connecting to live data…',
    live: `Live${age}`,
    stale: `Live data delayed${age}`,
  };
  const ok = status === 'live' || status === 'loading';
  return (
    <p
      className={`flex items-center gap-1.5 text-xs ${
        ok ? 'text-ink-500 dark:text-ink-400' : 'text-amber-700 dark:text-amber-400'
      }`}
      role="status"
    >
      {status === 'disabled' ? <WifiOff size={13} aria-hidden /> : <Radio size={13} aria-hidden />}
      {text[status]}
      {mock && ' · sample data'}
    </p>
  );
}
