// /trips/new (Phase 15): two ways to make a trip.
// - Trip by location (/trips/new/location): from A to B, Nansit suggests the buses.
// - Trip by bus route (/trips/new/route): the original wizard (pick routes, then stops).
// Old links with wizard params (/trips/new?routes=…) go straight to the route wizard.

import { Link, Navigate, useLocation } from 'react-router-dom';
import { Bus, ChevronRight, Navigation, type LucideIcon } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';

const OPTIONS: { to: string; title: string; text: string; icon: LucideIcon }[] = [
  {
    to: '/trips/new/location',
    title: 'Trip by location',
    text: 'I know where I’m going, but not which bus. Pick your start and end (a stop, a place or your location) and Nansit suggests the buses.',
    icon: Navigation,
  },
  {
    to: '/trips/new/route',
    title: 'Trip by bus route',
    text: 'I know which bus I take. Pick the route, then where you get on and off.',
    icon: Bus,
  },
];

export function NewTrip() {
  const { search } = useLocation();
  if (search) return <Navigate to={`/trips/new/route${search}`} replace />;
  return (
    <div>
      <PageHeader title="New trip" subtitle="How would you like to start?" />
      <ul className="space-y-3">
        {OPTIONS.map(({ to, title, text, icon: Icon }) => (
          <li key={to}>
            <Link to={to} className="card flex items-center gap-4 p-4 transition hover:border-accent active:scale-[0.99]">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
                <Icon size={24} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{title}</span>
                <span className="block text-sm text-ink-500 dark:text-ink-400">{text}</span>
              </span>
              <ChevronRight size={18} className="shrink-0 text-ink-400" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
