// Trip detail, interim (Phase 7): the saved trip's facts and an Edit button,
// so the wizard has somewhere to land. The live "next bus" view with the map
// replaces this in Phase 8.

import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, Pencil } from 'lucide-react';
import { BackLink } from '@/components/ui/BackLink';
import { EmptyState } from '@/components/ui/EmptyState';
import { TripSummary } from '@/components/trip/TripSummary';
import { useRoutes, useStops } from '@/data/hooks';
import { useSavedTrip } from '@/db/repo';

export function TripDetail() {
  const { id } = useParams();
  const trip = useSavedTrip(id);
  const { data: routes } = useRoutes();
  const { data: stops } = useStops();
  const routeById = useMemo(() => new Map(routes?.map((r) => [r.id, r])), [routes]);
  const stopById = useMemo(() => new Map(stops?.map((s) => [s.id, s])), [stops]);

  if (trip === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  if (trip === null) {
    return (
      <div>
        <BackLink fallback="/trips" label="Trips" />
        <EmptyState icon={AlertTriangle} title="Trip not found" description="It may have been deleted." />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <BackLink fallback="/trips" label="Trips" />
        <h1 className="text-xl font-semibold leading-tight tracking-tight">{trip.name}</h1>
      </div>
      <div className="card p-4">
        <TripSummary trip={trip} routeById={routeById} stopById={stopById} />
      </div>
      <Link to={`/trips/${trip.id}/edit`} className="btn-secondary w-full">
        <Pencil size={16} /> Edit trip
      </Link>
      <p className="text-sm text-ink-500 dark:text-ink-400">The live “next bus” view for this trip is coming next.</p>
    </div>
  );
}
