import { RT_SCHEMA_VERSION, type RtAllResponse } from '@/data/realtimeTypes';

/** Worker base URL from the build env (no trailing slash), or undefined if not configured. */
export function realtimeBaseUrl(): string | undefined {
  const raw = import.meta.env.VITE_RT_BASE_URL?.trim();
  return raw ? raw.replace(/\/+$/, '') : undefined;
}

/** `/rt/all?routes=…` with sorted route ids, so identical sets share a browser cache entry. */
export function realtimeUrl(base: string, routeIds?: readonly string[]): string {
  const ids = [...new Set(routeIds ?? [])].sort();
  return `${base}/rt/all${ids.length ? `?routes=${ids.map(encodeURIComponent).join(',')}` : ''}`;
}

export async function fetchRealtime(
  base: string,
  routeIds?: readonly string[],
  signal?: AbortSignal,
): Promise<RtAllResponse> {
  const res = await fetch(realtimeUrl(base, routeIds), { signal });
  if (!res.ok) throw new Error(`Live data unavailable (HTTP ${res.status})`);
  const body = (await res.json()) as RtAllResponse;
  if (body.v !== RT_SCHEMA_VERSION) {
    throw new Error(`Live data format v${body.v} doesn't match this app (v${RT_SCHEMA_VERSION}).`);
  }
  return body;
}
