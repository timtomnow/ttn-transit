// Basemaps: OpenFreeMap (free, no API key, OpenStreetMap data).
// Styles available (checked 2026-12-16): liberty, bright, positron, dark, fiord.
// Positron and Dark are muted greyscale maps, so route colours stand out;
// liberty/bright are full-colour street maps that would compete with them.

import type { ResolvedTheme } from '@/app/theme';

export const MAP_STYLES: Record<ResolvedTheme, string> = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};

/** The tile source adds its own OpenFreeMap / OpenMapTiles / OpenStreetMap credit. */
export const OSM_ATTRIBUTION = 'OpenFreeMap © OpenMapTiles © OpenStreetMap contributors';
/** BC Transit's open-data terms require attribution wherever their data is shown. */
export const TRANSIT_ATTRIBUTION = 'Transit data: BC Transit';
