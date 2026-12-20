import { useEffect, useState } from 'react';
import type { DataMeta, RouteFile, RouteInfo, ServiceDates, StopInfo } from './types';
import { loadMeta, loadPlaces, loadRoute, loadRoutes, loadServices, loadStops } from './loader';
import type { Place } from './placeTypes';
import { makeContext, type ScheduleContext } from '@/lib/schedule/context';

export type AsyncState<T> = { data?: T; error?: Error; loading: boolean };

/** Run a loader on mount (and when `key` changes). Loaders are memoised, so this is cheap. */
function useLoader<T>(load: (() => Promise<T>) | null, key: string): AsyncState<T> {
  const [state, setState] = useState<AsyncState<T>>({ loading: !!load });
  useEffect(() => {
    if (!load) {
      setState({ loading: false });
      return;
    }
    let alive = true;
    setState((s) => ({ data: s.data, loading: true }));
    load().then(
      (data) => alive && setState({ data, loading: false }),
      (error: unknown) =>
        alive &&
        setState({ error: error instanceof Error ? error : new Error(String(error)), loading: false }),
    );
    return () => {
      alive = false;
    };
    // `load` is a stable module function or derived from `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

export const useDataMeta = (): AsyncState<DataMeta> => useLoader(loadMeta, 'meta');
export const useRoutes = (): AsyncState<RouteInfo[]> => useLoader(loadRoutes, 'routes');
export const useStops = (): AsyncState<StopInfo[]> => useLoader(loadStops, 'stops');
/** The place list, fetched only once `enabled` (someone started a place search). */
export const usePlaces = (enabled: boolean): AsyncState<Place[]> =>
  useLoader(enabled ? loadPlaces : null, enabled ? 'places' : 'places:off');
/**
 * A schedule-engine context for these routes (services + route files), or
 * nothing while loading. Pass the same ids in any order; it's keyed sorted.
 */
export function useSchedule(routeIds: readonly string[] | null): AsyncState<ScheduleContext> {
  const ids = routeIds ? [...new Set(routeIds)].sort() : null;
  return useLoader(
    ids
      ? () =>
          Promise.all([loadServices(), ...ids.map((id) => loadRoute(id))]).then(([services, ...files]) =>
            makeContext(files as RouteFile[], services as ServiceDates),
          )
      : null,
    `schedule:${ids?.join(',') ?? ''}`,
  );
}

export const useRouteFile =(routeId: string | undefined): AsyncState<RouteFile> =>
  useLoader(routeId ? () => loadRoute(routeId) : null, `route:${routeId ?? ''}`);
