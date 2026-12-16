// Explore search: routes by number or name, stops by name or sign number. Pure.

import type { RouteInfo, StopInfo } from '@/data/types';

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();

/**
 * Routes matching `query`, best first: exact number ("15"), then numbers that
 * start with it ("1" → 1, 15, 15A), then names containing every word. Ties
 * keep route order. An empty query returns every route.
 */
export function searchRoutes(routes: readonly RouteInfo[], query: string): RouteInfo[] {
  const q = norm(query);
  if (!q) return [...routes];
  const words = q.split(/\s+/);
  const rank = (r: RouteInfo): number => {
    const short = norm(r.short);
    if (short === q) return 0;
    if (short.startsWith(q)) return 1;
    const name = norm(r.long);
    return words.every((w) => name.includes(w)) ? 2 : -1;
  };
  return routes
    .map((r) => ({ r, k: rank(r) }))
    .filter((x) => x.k >= 0)
    .sort((a, b) => a.k - b.k || a.r.sort - b.r.sort)
    .map((x) => x.r);
}

/**
 * Served stops matching `query`: a sign number prefix ("1105"), or names
 * containing every word ("woodgrove bay"). Needs at least 2 characters.
 */
export function searchStops(stops: readonly StopInfo[], query: string, limit = 8): StopInfo[] {
  const q = norm(query);
  if (q.length < 2) return [];
  const words = q.split(/\s+/);
  const numeric = /^\d+$/.test(q);
  const out: StopInfo[] = [];
  for (const s of stops) {
    if (!s.routes.length) continue;
    const hit = numeric ? s.code.startsWith(q) : words.every((w) => norm(s.name).includes(w));
    if (hit) out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}
