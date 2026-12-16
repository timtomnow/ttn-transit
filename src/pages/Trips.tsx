import { Link } from 'react-router-dom';
import { Bookmark, Plus } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { useSavedTrips } from '@/db/repo';

export function Trips() {
  const trips = useSavedTrips();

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
          {/* Full trip cards + detail view land in Phase 8. */}
          {trips.map((t) => (
            <li key={t.id} className="card p-4 font-medium">
              {t.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
