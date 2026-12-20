// Typed access to the generated static data in public/data/ (plan.md §5.1).
//
// - meta.json is fetched with `no-cache` (the service worker serves it
//   network-first) so a nightly data refresh is noticed.
// - Every other file is requested as `<file>?v=<content hash from meta>`, so it
//   can be cached forever (service worker: cache-first) and is re-fetched only
//   when its content changes.
// - Results are memoised per page load; a failed fetch is not memoised.

import type { DataMeta, RouteFile, RouteInfo, ServiceDates, StopInfo } from './types';
import { DATA_SCHEMA_VERSION } from './types';
import { unpackPlaces, type Place, type PlacesFile } from './placeTypes';
// The place list (Phase 14) ships with the app: Vite copies it to
// assets/places-<hash>.json, so the URL changes whenever the list does.
import placesUrl from '../../places/places.json?url';

const dataUrl = (file: string) => `${import.meta.env.BASE_URL}data/${file}`;

const memo = new Map<string, Promise<unknown>>();

function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  let p = memo.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load();
    memo.set(key, p);
    p.catch(() => memo.delete(key));
  }
  return p;
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`Failed to load ${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export function loadMeta(): Promise<DataMeta> {
  return once('meta', async () => {
    const meta = await getJson<DataMeta>(dataUrl('meta.json'), { cache: 'no-cache' });
    if (meta.schemaVersion !== DATA_SCHEMA_VERSION) {
      throw new Error(
        `Schedule data format v${meta.schemaVersion} doesn't match this app (v${DATA_SCHEMA_VERSION}). Refresh to update.`,
      );
    }
    return meta;
  });
}

export function loadRoutes(): Promise<RouteInfo[]> {
  return once('routes', async () => {
    const meta = await loadMeta();
    return getJson<RouteInfo[]>(dataUrl(`routes.json?v=${meta.files.routes}`));
  });
}

export function loadStops(): Promise<StopInfo[]> {
  return once('stops', async () => {
    const meta = await loadMeta();
    return getJson<StopInfo[]>(dataUrl(`stops.json?v=${meta.files.stops}`));
  });
}

export function loadServices(): Promise<ServiceDates> {
  return once('services', async () => {
    const meta = await loadMeta();
    return getJson<ServiceDates>(dataUrl(`services.json?v=${meta.files.services}`));
  });
}

export function loadRoute(routeId: string): Promise<RouteFile> {
  return once(`route:${routeId}`, async () => {
    const meta = await loadMeta();
    const hash = meta.routeFiles[routeId];
    if (!hash) throw new Error(`Unknown route ${routeId}`);
    return getJson<RouteFile>(dataUrl(`route/${encodeURIComponent(routeId)}.json?v=${hash}`));
  });
}

/**
 * The searchable place list (~130 KB gzipped). Loaded only when someone
 * searches or opens a "near" screen; the service worker then keeps it.
 */
export function loadPlaces(): Promise<Place[]> {
  return once('places', async () => unpackPlaces(await getJson<PlacesFile>(placesUrl)));
}

/** For tests (and a future "reload data" action). */
export function clearDataCache(): void {
  memo.clear();
}
