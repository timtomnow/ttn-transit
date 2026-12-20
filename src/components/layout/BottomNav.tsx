import { NavLink } from 'react-router-dom';
import { NAV } from './nav';

export function BottomNav() {
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-200 bg-white/90 backdrop-blur dark:border-ink-800 dark:bg-ink-900/90 md:hidden"
      style={{ paddingBottom: 'var(--safe-bottom)' }}
    >
      {/* 71 px + the 1 px border = 72 px: exactly the room AppShell's <main> leaves
          at the bottom, so sticky bars (the wizards' Back / Next) sit right on top. */}
      <div
        className="mx-auto grid h-[71px] max-w-md items-center px-2 pb-2 pt-1"
        style={{ gridTemplateColumns: `repeat(${NAV.length}, minmax(0, 1fr))` }}
      >
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              [
                'relative flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium transition',
                isActive ? 'text-accent' : 'text-ink-500 dark:text-ink-400',
              ].join(' ')
            }
          >
            <Icon size={20} />
            {label}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
