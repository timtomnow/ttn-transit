import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Bookmark, Info, Map, Plus, Search, type LucideIcon } from 'lucide-react';
import { Logo } from '@/components/layout/Logo';
import { HomeNextBus } from '@/components/trip/HomeNextBus';

type Action = { to: string; title: string; description: string; icon: LucideIcon };

const ACTIONS: Action[] = [
  {
    to: '/explore/map',
    title: 'Live bus map',
    description: 'Every bus on one map, live. Hide routes or buses to see just the ones you want.',
    icon: Map,
  },
  {
    to: '/explore',
    title: 'Explore bus routes and stops',
    description:
      'Find a route, stop or place (or the stops near you), then open it for live buses, next arrivals and alerts.',
    icon: Search,
  },
  {
    to: '/trips/new',
    title: 'New trip',
    description: 'Pick your routes and stops once, then check your bus in one tap.',
    icon: Plus,
  },
  {
    to: '/trips',
    title: 'My trips',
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

      <ul className="grid grid-cols-2 items-start gap-3">
        {ACTIONS.map((a) => (
          <ActionCard key={a.to} action={a} />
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

/** A compact Home action: icon + title open it; ⓘ shows or hides what it does. */
function ActionCard({ action: { to, title, description, icon: Icon } }: { action: Action }) {
  const [open, setOpen] = useState(false);
  const descId = `home-action-${to.replace(/\W+/g, '-')}`;
  return (
    <li className="card relative transition hover:border-accent">
      <Link to={to} className="flex min-h-[7.5rem] flex-col gap-3 p-4 pr-10 active:scale-[0.99]">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
          <Icon size={22} aria-hidden />
        </span>
        <span className="font-semibold leading-snug">{title}</span>
      </Link>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={descId}
        aria-label={`${open ? 'Hide' : 'Show'} what ${title} does`}
        className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-lg text-ink-400 hover:bg-ink-100 hover:text-ink-600 dark:hover:bg-ink-800 dark:hover:text-ink-300"
      >
        <Info size={16} aria-hidden />
      </button>
      {open && (
        <p id={descId} className="-mt-1 px-4 pb-4 text-sm text-ink-500 dark:text-ink-400">
          {description}
        </p>
      )}
    </li>
  );
}
