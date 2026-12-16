import { Route } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';

export function TripNew() {
  return (
    <div>
      <PageHeader title="Create trip" />
      <EmptyState
        icon={Route}
        title="Coming soon"
        description="A short wizard: routes → stops → when → preview (Phase 7)."
      />
    </div>
  );
}
