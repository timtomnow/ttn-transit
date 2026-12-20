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
    title: 'Routes & stops',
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
  // Which card's description is showing (one at a time), as a full-width
  // strip under that card's row, so the cards themselves never change size.
  const [openTo, setOpenTo] = useState<string>();
  const openIndex = ACTIONS.findIndex((a) => a.to === openTo);
  const open = openIndex >= 0 ? ACTIONS[openIndex] : undefined;
  return (
    <div>
      <header className="mb-8 md:hidden">
        <Logo height={36} />
      </header>
      <h1 className="sr-only">Home</h1>
      <HomeNextBus />

      <ul className="grid grid-cols-2 gap-3">
        {ACTIONS.flatMap((a, i) => {
          const card = (
            <ActionCard
              key={a.to}
              action={a}
              open={openTo === a.to}
              onToggle={() => setOpenTo((t) => (t === a.to ? undefined : a.to))}
            />
          );
          // After each row of two, the open card's description (if it's in this row).
          const rowEnd = i % 2 === 1 || i === ACTIONS.length - 1;
          return rowEnd && open && Math.floor(openIndex / 2) === Math.floor(i / 2)
            ? [
                card,
                <li key="desc" id={descId(open.to)} className="col-span-2 rounded-2xl bg-accent/5 px-4 py-3 text-sm">
                  <span className="font-semibold">{open.title}:</span>{' '}
                  <span className="text-ink-600 dark:text-ink-300">{open.description}</span>
                </li>,
              ]
            : [card];
        })}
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

const descId = (to: string) => `home-action-${to.replace(/\W+/g, '-')}`;

/**
 * A Home action: a centred icon + title that open it, and a bottom row with
 * ⓘ to show or hide what it does (shown under the row by Home). Every card
 * is the same size.
 */
function ActionCard({
  action: { to, title, icon: Icon },
  open,
  onToggle,
}: {
  action: Action;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <li className={`card flex flex-col overflow-hidden transition hover:border-accent ${open ? 'border-accent' : ''}`}>
      <Link
        to={to}
        className="flex flex-1 flex-col items-center justify-center gap-2.5 px-3 pb-3 pt-5 text-center active:scale-[0.99]"
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent/10 text-accent">
          <Icon size={24} aria-hidden />
        </span>
        <span className="font-semibold leading-snug">{title}</span>
      </Link>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={open ? descId(to) : undefined}
        aria-label={`${open ? 'Hide' : 'Show'} what ${title} does`}
        className={`flex h-10 w-full items-center justify-center border-t border-ink-100 hover:bg-ink-50 hover:text-ink-600 dark:border-ink-800 dark:hover:bg-ink-800/50 dark:hover:text-ink-300 ${
          open ? 'text-accent' : 'text-ink-400'
        }`}
      >
        <Info size={16} aria-hidden />
      </button>
    </li>
  );
}
