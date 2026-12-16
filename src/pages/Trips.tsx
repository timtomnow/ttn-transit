import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Bookmark, ChevronRight, Plus } from 'lucide-react';
import { TripSummary } from '@/components/trip/TripSummary';
import { useRoutes, useStops } from '@/data/hooks';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { useSavedTrips } from '@/db/repo';

export function Trips() {
  const trips = useSavedTrips();
  const { data: routes } = useRoutes();
  const { data: stops } = useStops();
  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);

  const newTrip = (
    <Link to="/trips/new" className="btn-primary">
      <Plus size={16} /> Create trip
    </Link>
  );

  return (
    <div>
      <PageHeader title="Saved trips" actions={trips && trips.length > 0 ? newTrip : undefined} />
      {trips === undefined ? null : trips.length === 0 ? (
        <EmptyState
          icon={Bookmark}
          title="No saved trips yet"
          description="Create a trip to see your next bus at a glance."
          action={newTrip}
        />
      ) : (
        <ul className="space-y-2">
          {/* Live "next bus" cards, reordering and delete land in Phase 8. */}
          {trips.map((t) => (
            <li key={t.id}>
              <Link to={`/trips/${t.id}`} className="card flex items-center gap-3 p-4 hover:bg-ink-50 dark:hover:bg-ink-800/50">
                <span className="min-w-0 flex-1">
                  <span className="mb-1.5 block font-semibold">{t.name}</span>
                  <TripSummary trip={t} routeById={routeById} stopById={stopById} compact />
                </span>
                <ChevronRight size={16} className="shrink-0 text-ink-300" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
