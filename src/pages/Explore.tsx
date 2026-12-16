import { Map } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';

export function Explore() {
  return (
    <div>
      <PageHeader title="Explore bus routes" />
      <EmptyState
        icon={Map}
        title="Coming soon"
        description="Route list, live buses, stop arrivals and alerts (Phase 6)."
      />
    </div>
  );
}
