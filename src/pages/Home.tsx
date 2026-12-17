import { Link } from 'react-router-dom';
import { BookOpen, Bookmark, ChevronRight, Map, Plus, type LucideIcon } from 'lucide-react';
import { Logo } from '@/components/layout/Logo';
import { HomeNextBus } from '@/components/trip/HomeNextBus';

type Action = { to: string; title: string; description: string; icon: LucideIcon };

const ACTIONS: Action[] = [
  {
    to: '/explore',
    title: 'Explore bus routes',
    description: 'Live buses, arrival times and alerts for every route.',
    icon: Map,
  },
  {
    to: '/trips/new',
    title: 'Create trip',
    description: 'Pick your routes and stops once, then check your bus in one tap.',
    icon: Plus,
  },
  {
    to: '/trips',
    title: 'Saved trips',
    description: 'Your next bus, live, for each trip you’ve saved.',
    icon: Bookmark,
  },
];

export function Home() {
  return (
    <div>
      <header className="mb-8 md:hidden">
        <Logo height={36} />
      </header>
      <h1 className="sr-only">Home</h1>
      <HomeNextBus />

      <ul className="space-y-3">
        {ACTIONS.map(({ to, title, description, icon: Icon }) => (
          <li key={to}>
            <Link
              to={to}
              className="card flex items-center gap-4 p-4 transition hover:border-accent active:scale-[0.99]"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
                <Icon size={24} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{title}</span>
                <span className="block text-sm text-ink-500 dark:text-ink-400">
                  {description}
                </span>
              </span>
              <ChevronRight size={18} className="shrink-0 text-ink-400" />
            </Link>
          </li>
        ))}
      </ul>
      <Link
        to="/help"
        className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-ink-600 hover:text-ink-900 dark:text-ink-300 dark:hover:text-ink-50"
      >
        <BookOpen size={16} /> New to Nansit? Help &amp; guides
      </Link>
    </div>
  );
}
