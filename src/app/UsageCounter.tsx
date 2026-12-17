import { useEffect, useRef } from 'react';
import { useAuth } from './auth';
import { useSettings } from '@/db/repo';
import { updateUsageState } from '@/db/usage';
import { flushUsage, noteActive, noteAppOpen } from '@/lib/analytics';
import { REOPEN_AFTER_MS } from '@/lib/usage/events';

/**
 * Anonymous usage counts (Phase 10B), app-wide part: counts app opens (a
 * cold start, or coming back after 30 min in the background) and the
 * once-per-period events, sends the queue when the app is hidden or comes
 * back online, and marks this device as the admin's once the admin logs in
 * (so testing can be told apart from real use). Renders nothing.
 */
export function UsageCounter() {
  const settings = useSettings();
  const mode = settings?.mode;
  const loaded = settings !== undefined;
  const { profile } = useAuth();
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // Cold start.
  const opened = useRef(false);
  useEffect(() => {
    if (!loaded || opened.current) return;
    opened.current = true;
    void noteAppOpen(modeRef.current);
    const t = setTimeout(() => void flushUsage(), 3000);
    return () => clearTimeout(t);
  }, [loaded]);

  // Mode chosen on Welcome (or changed by login / logout): count today's split.
  useEffect(() => {
    if (opened.current && mode) void noteActive(mode);
  }, [mode]);

  // Background / foreground, and reconnecting.
  useEffect(() => {
    let hiddenAt: number | undefined;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        void flushUsage();
      } else if (hiddenAt !== undefined && Date.now() - hiddenAt > REOPEN_AFTER_MS) {
        hiddenAt = undefined;
        void noteAppOpen(modeRef.current);
      }
    };
    const onOnline = () => void flushUsage();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // The admin's device: mark its counts as admin use from now on.
  const isAdmin = profile?.isAdmin === true;
  useEffect(() => {
    if (isAdmin) void updateUsageState({ adminDevice: true });
  }, [isAdmin]);

  return null;
}
