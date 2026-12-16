import { useState } from 'react';
import type { SavedTrip } from '@/types';
import { StepWhen } from '@/components/wizard/StepWhen';
import { updateSavedTrip } from '@/db/repo';
import { draftDeparture, EMPTY_DRAFT, type TripDraft } from '@/lib/trip';

/** Change a trip's "When" in place (Now ↔ a set time), without the wizard. */
export function DepartureSheet({ trip, onClose }: { trip: SavedTrip; onClose: () => void }) {
  const [d, setD] = useState<TripDraft>(() => ({
    ...EMPTY_DRAFT,
    when: trip.departure.kind,
    time: trip.departure.kind === 'fixed' ? trip.departure.time : EMPTY_DRAFT.time,
    days: trip.departure.kind === 'fixed' ? [...trip.departure.days] : EMPTY_DRAFT.days,
  }));
  const problems = d.when === 'fixed' && !d.days.length ? ['Pick at least one day.'] : [];
  const save = async () => {
    await updateSavedTrip(trip.id, { departure: draftDeparture(d) });
    onClose();
  };
  return (
    <div className="card space-y-4 p-4">
      <StepWhen draft={d} problems={problems} onChange={(patch) => setD((x) => ({ ...x, ...patch }))} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn-primary" disabled={problems.length > 0} onClick={() => void save()}>
          Save
        </button>
      </div>
    </div>
  );
}
