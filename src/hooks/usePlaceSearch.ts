// Place search for a text box (Phase 14). The place list is fetched the
// first time 2+ characters are typed (or when `preload`), then searched on
// the device.

import { useMemo, useState } from 'react';
import { usePlaces } from '@/data/hooks';
import type { Place } from '@/data/placeTypes';
import { makePlaceIndex, searchPlaces, type PlaceHit } from '@/lib/places';

export function usePlaceSearch(
  query: string,
  { limit = 6, preload = false }: { limit?: number; preload?: boolean } = {},
): { hits: PlaceHit[]; places?: Place[]; loading: boolean; error?: Error } {
  const wanted = preload || query.trim().length >= 2;
  // Once wanted, stay loaded (clearing the box shouldn't drop the list).
  const [on, setOn] = useState(wanted);
  if (wanted && !on) setOn(true);
  const { data: places, loading, error } = usePlaces(on);
  const index = useMemo(() => (places ? makePlaceIndex(places) : undefined), [places]);
  const hits = useMemo(() => (index ? searchPlaces(index, query, limit) : []), [index, query, limit]);
  return { hits, places, loading, error };
}
