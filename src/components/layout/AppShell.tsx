import { useLayoutEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { BottomNav } from './BottomNav';
import { FeedNotice } from '@/components/realtime/FeedNotice';

// One responsive shell for both form factors: a left sidebar on md+ screens,
// a bottom tab bar on phones. The content column is identical either way.
export function AppShell() {
  const mainRef = useScrollRestoration();
  return (
    <div className="flex h-full bg-ink-50 text-ink-900 dark:bg-ink-950 dark:text-ink-50">
      <Sidebar />
      <main
        ref={mainRef}
        className="flex-1 overflow-y-auto overscroll-y-none pb-[calc(72px+var(--safe-bottom))] md:pb-0"
        style={{ paddingTop: 'var(--safe-top)' }}
      >
        <div className="mx-auto w-full max-w-4xl px-4 py-6 md:px-8 md:py-10">
          <FeedNotice />
          <Outlet />
        </div>
      </main>
      <BottomNav />
    </div>
  );
}

/**
 * <main> scrolls, not the window, so the browser can't restore positions.
 * New screens start at the top; Back returns to where you were. Search-param
 * changes on the same screen (e.g. typing a search) don't scroll.
 */
function useScrollRestoration() {
  const ref = useRef<HTMLElement>(null);
  const location = useLocation();
  const navType = useNavigationType();
  const saved = useRef(new Map<string, number>());
  const prev = useRef({ key: location.key, path: location.pathname });

  // Remember each entry's position as you scroll (by the time a new screen
  // renders, the old one's height is gone and scrollTop may be clamped).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const key = location.key;
    const onScroll = () => saved.current.set(key, el.scrollTop);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [location.key]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const before = prev.current;
    prev.current = { key: location.key, path: location.pathname };
    if (before.path === location.pathname) return;
    // Restore after the screen has rendered its content.
    const target = navType === 'POP' ? (saved.current.get(location.key) ?? 0) : 0;
    el.scrollTop = target;
    if (!target) return;
    // The screen may still be loading its data (too short to scroll that far):
    // keep trying for up to a second, unless the user scrolls first.
    const until = performance.now() + 1000;
    let raf = 0;
    const retry = () => {
      if (el.scrollTop === target || performance.now() > until) return;
      el.scrollTop = target;
      raf = requestAnimationFrame(retry);
    };
    const stop = () => cancelAnimationFrame(raf);
    el.addEventListener('wheel', stop, { once: true, passive: true });
    el.addEventListener('touchstart', stop, { once: true, passive: true });
    raf = requestAnimationFrame(retry);
    return () => {
      stop();
      el.removeEventListener('wheel', stop);
      el.removeEventListener('touchstart', stop);
    };
  }, [location.key, location.pathname, navType]);

  return ref;
}
