// Our overlay sources and layers, drawn on top of the OpenFreeMap basemap.
// Re-added after every basemap (theme) switch, because setStyle() replaces
// everything on the map.

import type { LayerSpecification, Map as MlMap } from 'maplibre-gl';
import type { ResolvedTheme } from '@/app/theme';
import { EMPTY_COLLECTION } from '@/lib/map';

export const SRC = {
  lines: 'nansit-lines',
  stops: 'nansit-stops',
  pins: 'nansit-pins',
  vehicles: 'nansit-vehicles',
} as const;

export const LAYER = {
  lineCasing: 'nansit-line-casing',
  line: 'nansit-line',
  stop: 'nansit-stop',
  timepoint: 'nansit-timepoint',
  timepointLabel: 'nansit-timepoint-label',
  pin: 'nansit-pin',
  vehicle: 'nansit-vehicle',
} as const;

// OpenFreeMap serves these font stacks.
const FONT = ['Noto Sans Regular'];
const FONT_BOLD = ['Noto Sans Bold'];

const PALETTE: Record<ResolvedTheme, { casing: string; stopFill: string; halo: string; text: string }> = {
  light: { casing: '#FFFFFF', stopFill: '#FFFFFF', halo: '#FFFFFF', text: '#3F3F46' }, // ink-700
  dark: { casing: '#18181B', stopFill: '#18181B', halo: '#18181B', text: '#D4D4D8' }, // ink-900 / ink-300
};

const byZoom = (...stops: number[]) => ['interpolate', ['linear'], ['zoom'], ...stops] as unknown as number;

function layers(theme: ResolvedTheme): LayerSpecification[] {
  const c = PALETTE[theme];
  return [
    {
      id: LAYER.lineCasing,
      type: 'line',
      source: SRC.lines,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      filter: ['!', ['coalesce', ['get', 'muted'], false]],
      paint: { 'line-color': c.casing, 'line-width': byZoom(10, 4, 14, 7, 17, 12) },
    },
    {
      id: LAYER.line,
      type: 'line',
      source: SRC.lines,
      layout: {
        'line-join': 'round',
        'line-cap': 'round',
        // Muted (context) lines underneath the ones you ride.
        'line-sort-key': ['case', ['coalesce', ['get', 'muted'], false], 0, 1],
      },
      paint: {
        'line-color': ['get', 'color'],
        // Zoom must be the outer expression in MapLibre; muted chooses within each stop.
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          10,
          ['case', ['coalesce', ['get', 'muted'], false], 1.5, 2],
          14,
          ['case', ['coalesce', ['get', 'muted'], false], 2.5, 4],
          17,
          ['case', ['coalesce', ['get', 'muted'], false], 4, 8],
        ] as unknown as number,
        'line-opacity': ['case', ['coalesce', ['get', 'muted'], false], 0.4, 1],
      },
    },
    {
      // In-between (estimated-time) stops: only once you're zoomed in.
      id: LAYER.stop,
      type: 'circle',
      source: SRC.stops,
      minzoom: 13,
      filter: ['!', ['get', 'timepoint']],
      paint: {
        'circle-radius': byZoom(13, 2.5, 17, 5.5),
        'circle-color': c.stopFill,
        'circle-stroke-color': ['get', 'color'],
        'circle-stroke-width': byZoom(13, 1.5, 17, 2.5),
      },
    },
    {
      // Timed stops: always, and bigger.
      id: LAYER.timepoint,
      type: 'circle',
      source: SRC.stops,
      filter: ['get', 'timepoint'],
      paint: {
        'circle-radius': byZoom(10, 3.5, 14, 5.5, 17, 8),
        'circle-color': c.stopFill,
        'circle-stroke-color': ['get', 'color'],
        'circle-stroke-width': byZoom(10, 2, 17, 3),
      },
    },
    {
      id: LAYER.timepointLabel,
      type: 'symbol',
      source: SRC.stops,
      minzoom: 13.5,
      filter: ['get', 'timepoint'],
      layout: {
        'text-field': ['get', 'name'],
        'text-font': FONT,
        'text-size': 11,
        'text-anchor': 'top',
        'text-offset': [0, 0.9],
        'text-max-width': 9,
        'text-optional': true,
      },
      paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.5 },
    },
    {
      id: LAYER.pin,
      type: 'symbol',
      source: SRC.pins,
      layout: {
        'icon-image': ['concat', 'nansit-pin:', ['get', 'kind']],
        'icon-anchor': 'bottom',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        // A/B for the first bus, C/D the second, E/F the third (lib/map tripPins).
        'text-field': ['get', 'label'],
        'text-font': FONT_BOLD,
        'text-size': 14,
        'text-anchor': 'left',
        'text-offset': [1.1, -1.9],
        'text-optional': true,
      },
      paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.5 },
    },
    {
      // Live buses: the icon turns with the bus's heading; the route number stays upright.
      id: LAYER.vehicle,
      type: 'symbol',
      source: SRC.vehicles,
      layout: {
        'icon-image': ['get', 'icon'],
        'icon-rotate': ['get', 'bearing'],
        'icon-rotation-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'text-field': ['get', 'label'],
        'text-font': FONT_BOLD,
        // A trip-less bus's "*" needs to be bigger than a route number to read.
        'text-size': ['case', ['==', ['get', 'label'], '*'], 18, 11],
        'text-offset': ['case', ['==', ['get', 'label'], '*'], ['literal', [0, 0.25]], ['literal', [0, 0]]],
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': ['get', 'textColor'] },
    },
  ];
}

/** Add our (empty) sources and layers to a freshly loaded basemap style. */
export function installOverlay(map: MlMap, theme: ResolvedTheme): void {
  for (const id of Object.values(SRC)) {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY_COLLECTION });
  }
  for (const layer of layers(theme)) {
    if (!map.getLayer(layer.id)) map.addLayer(layer);
  }
}

/** Layers a tap can hit, most specific first. */
export const TAPPABLE = [LAYER.vehicle, LAYER.pin, LAYER.timepoint, LAYER.stop] as const;
