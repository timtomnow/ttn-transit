import { AlertTriangle, Map } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { RouteChip } from '@/components/ui/RouteChip';
import { useRoutes } from '@/data/hooks';

// Phase 1: lists routes from the generated data. Search, live bus counts,
// alerts and route/stop detail pages land in Phase 6.
export function Explore() {
  const { data: routes, error, loading } = useRoutes();

  return (
    <div>
      <PageHeader title="Explore bus routes" />
      {error ? (
        <EmptyState icon={AlertTriangle} title="Couldn’t load routes" description={error.message} />
      ) : loading || !routes ? (
        <p className="text-sm text-ink-500">Loading routes…</p>
      ) : routes.length === 0 ? (
        <EmptyState icon={Map} title="No routes found" />
      ) : (
        <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
          {routes.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-4 py-3">
              <RouteChip route={r} />
              <span className="font-medium">{r.long}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
