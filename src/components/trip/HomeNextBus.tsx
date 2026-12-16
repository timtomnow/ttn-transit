import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { NextBusCard } from '@/components/trip/NextBusCard';
import { useRoutes, useStops } from '@/data/hooks';
import { useSavedTrips, useSettings } from '@/db/repo';
import { useTripBoards } from '@/hooks/useTripBoards';
import { shortStopName } from '@/lib/trip';

/** Home: the next bus for the trip you opened last (or your first trip). Nothing if you have no trips. */
export function HomeNextBus() {
  const settings = useSettings();
  const trips = useSavedTrips();
  const trip = trips?.find((t) => t.id === settings?.lastOpenedTripId) ?? trips?.[0];
  const one = useMemo(() => (trip ? [trip] : undefined), [trip]);
  const { boards, now } = useTripBoards(one);
  const { data: routes } = useRoutes();
  const { data: stops } = useStops();
  if (!trip) return null;

  const b = boards?.get(trip.id);
  const next = b?.board.next;
  const alight = trip.legs[0]?.alight;
  const alightName = alight?.kind === 'stop' ? stops?.find((s) => s.id === alight.stopId)?.name : undefined;
  return (
    <Link to={`/trips/${trip.id}`} className="card mb-6 block p-4 transition hover:border-accent">
      <span className="mb-3 flex items-center gap-2">
        <span className="label">Next bus</span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{trip.name}</span>
        {!!b?.alertCount && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-label="Has alerts" />}
        <ChevronRight size={16} className="shrink-0 text-ink-400" />
      </span>
      {b ? (
        <NextBusCard
          option={next}
          route={next ? routes?.find((r) => r.id === next.routeId) : undefined}
          now={now}
          alightName={alightName && shortStopName(alightName)}
          empty="No buses found in the timetable."
        />
      ) : (
        <p className="text-sm text-ink-500">Loading…</p>
      )}
    </Link>
  );
}
