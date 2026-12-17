import { NavLink } from 'react-router-dom';
import { BookOpen, Info } from 'lucide-react';
import { Logo } from './Logo';
import { NAV } from './nav';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  [
    'flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition',
    isActive
      ? 'bg-accent text-accent-fg'
      : 'text-ink-700 hover:bg-ink-100 dark:text-ink-300 dark:hover:bg-ink-800',
  ].join(' ');

export function Sidebar() {
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-ink-200 bg-white dark:border-ink-800 dark:bg-ink-900 md:flex md:flex-col">
      <div className="px-6 py-6">
        <Logo />
      </div>
      <nav className="flex-1 px-3">
        <ul className="space-y-1">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink to={to} end={end} className={linkClass}>
                <Icon size={18} />
                {label}
              </NavLink>
            </li>
          ))}
          <li>
            <NavLink to="/help" className={linkClass}>
              <BookOpen size={18} />
              Help
            </NavLink>
          </li>
          <li>
            <NavLink to="/about" className={linkClass}>
              <Info size={18} />
              About
            </NavLink>
          </li>
        </ul>
      </nav>
    </aside>
  );
}
