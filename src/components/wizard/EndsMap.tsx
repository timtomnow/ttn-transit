import { useMemo } from 'react';
import type { LatLon } from '@/data/placeTypes';
import { TransitMap } from '@/components/map';
import { boundsAround, boundsOf, endPins } from '@/lib/map';

type End = { name: string; points: readonly LatLon[] };

/**
 * "Trip by location", step 1: where you chose, on a map. A = start, B = end
 * (nothing joins them: the buses come next). One end only: centred on it.
 */
export function EndsMap({ from, to }: { from?: End; to?: End }) {
  const key = JSON.stringify([from?.points, to?.points]);
  const pins = useMemo(
    () => endPins(from && { name: from.name, points: [...from.points] }, to && { name: to.name, points: [...to.points] }),
    // ends by value (rebuilt every render)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, from?.name, to?.name],
  );
  const bounds = useMemo(() => {
    if (pins.features.length === 1) return boundsAround(pins.features[0].geometry.coordinates, 500);
    return boundsOf(pins);
  }, [pins]);
  if (!pins.features.length) return null;
  return (
    <TransitMap
      className="h-52 w-full overflow-hidden rounded-2xl md:h-72"
      label={`Map of ${[from && `the start (A): ${from.name}`, to && `the end (B): ${to.name}`].filter(Boolean).join(', ')}`}
      pins={pins}
      fitBounds={bounds}
      showLocate
      cooperativeGestures
    />
  );
}
