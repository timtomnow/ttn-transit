// The MapLibre map. Loaded lazily through ./index.tsx: never import this file
// directly, or the ~1 MB MapLibre bundle lands in the main chunk.

import { useEffect, useRef, useState } from 'react';
import {
  AttributionControl,
  GeolocateControl,
  Map as MlMap,
  NavigationControl,
  setWorkerUrl,
  type GeoJSONSource,
} from 'maplibre-gl';
// MapLibre 6 loads its web worker from a separate file. Vite renames and moves
// chunks, so hand it the worker's real URL.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './map.css';
import { useTheme } from '@/app/theme';
import { useOnline } from '@/hooks/useOnline';
import {
  boundsKey,
  easeInOut,
  MAP_STYLES,
  NANAIMO_CENTER,
  TRANSIT_ATTRIBUTION,
  tweenPose,
  vehicleFeatures,
  type MarkerPose,
} from '@/lib/map';
import { addMissingIcon } from './icons';
import { installOverlay, LAYER, SRC, TAPPABLE } from './layers';
import type { TransitMapProps } from './types';

setWorkerUrl(workerUrl);

/** How long a bus takes to glide to its new position. */
const TWEEN_MS = 1500;
const FIT_PADDING = 40;
/** Finger-sized tap target around small stops, in CSS px. */
const TAP_SLOP = 14;

type SourceData = Parameters<GeoJSONSource['setData']>[0];

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export default function TransitMap({
  lines,
  stops,
  pins,
  vehicles,
  vehiclesStale = false,
  fitBounds,
  showLocate = false,
  cooperativeGestures = false,
  onStopClick,
  onVehicleClick,
  className = '',
  label = 'Map',
}: TransitMapProps) {
  const { resolved: theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const online = useOnline();
  const mapRef = useRef<MlMap | null>(null);
  const themeRef = useRef(theme);
  const labelRef = useRef(label);
  const styleThemeRef = useRef(theme);
  const fittedRef = useRef(boundsKey(fitBounds));
  const posesRef = useRef(new Map<string, MarkerPose>());
  const clickRef = useRef({ onStopClick, onVehicleClick });
  // Bumped each time a basemap finishes loading and our layers are (re)added,
  // so the data effects below push their data again.
  const [styleGen, setStyleGen] = useState(0);
  const [failed, setFailed] = useState<string>();

  useEffect(() => {
    themeRef.current = theme;
    clickRef.current = { onStopClick, onVehicleClick };
  });

  // Create the map once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let map: MlMap;
    try {
      map = new MlMap({
        container,
        style: MAP_STYLES[themeRef.current],
        center: NANAIMO_CENTER,
        zoom: 12,
        bounds: fitBounds ?? undefined,
        fitBoundsOptions: { padding: FIT_PADDING, maxZoom: 16 },
        attributionControl: false,
        // A flat, north-up map: easier to read at a glance, no accidental tilts.
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        maxPitch: 0,
        cooperativeGestures,
      });
    } catch (e) {
      // Most likely no WebGL (very old phone, or disabled).
      setFailed(e instanceof Error ? e.message : String(e));
      return;
    }
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    // Always expanded (never the collapsed ⓘ button), so the credits stay visible.
    map.addControl(new AttributionControl({ compact: false, customAttribution: TRANSIT_ATTRIBUTION }), 'bottom-right');

    map.setMissingStyleImageResolver((id) => addMissingIcon(map, id));
    // MapLibre already makes the canvas container a "Map" region; give it our name.
    map.getContainer().querySelector('[role="region"]')?.setAttribute('aria-label', labelRef.current);
    map.on('style.load', () => {
      installOverlay(map, styleThemeRef.current);
      setStyleGen((g) => g + 1);
    });

    // Taps: look in a finger-sized box, prefer buses, then pins, then stops.
    map.on('click', (e) => {
      const { x, y } = e.point;
      const layers = TAPPABLE.filter((id) => map.getLayer(id));
      const hits = map.queryRenderedFeatures(
        [
          [x - TAP_SLOP, y - TAP_SLOP],
          [x + TAP_SLOP, y + TAP_SLOP],
        ],
        { layers },
      );
      const rank = (id: string) => TAPPABLE.indexOf(id as (typeof TAPPABLE)[number]);
      const hit = hits.sort((a, b) => rank(a.layer.id) - rank(b.layer.id))[0];
      if (!hit) return;
      const { onStopClick: onStop, onVehicleClick: onVehicle } = clickRef.current;
      if (hit.layer.id === LAYER.vehicle) onVehicle?.(String(hit.properties.id));
      else onStop?.(String(hit.properties.stopId));
    });
    for (const id of TAPPABLE) {
      map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
    }

    mapRef.current = map;
    return () => {
      mapRef.current = null;
      map.remove();
    };
    // Created once; later prop changes are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Theme → basemap. A full style reload; 'style.load' re-adds our overlay.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleThemeRef.current === theme) return;
    styleThemeRef.current = theme;
    map.setStyle(MAP_STYLES[theme], { diff: false });
  }, [theme]);

  // "You are here" (MapLibre's own control: the browser's location API,
  // nothing is sent anywhere).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !showLocate) return;
    const ctl = new GeolocateControl({
      positionOptions: { enableHighAccuracy: true },
      trackUserLocation: true,
      showAccuracyCircle: true,
    });
    map.addControl(ctl, 'top-right');
    return () => {
      // On unmount the map-creation cleanup (declared earlier, so run first)
      // has already removed the map, and the control with it.
      if (mapRef.current === map) map.removeControl(ctl);
    };
  }, [showLocate]);

  // Static layers.
  useEffect(() => setSourceData(mapRef.current, SRC.lines, lines), [lines, styleGen]);
  useEffect(() => setSourceData(mapRef.current, SRC.stops, stops), [stops, styleGen]);
  useEffect(() => setSourceData(mapRef.current, SRC.pins, pins), [pins, styleGen]);

  // Buses: glide from where they're drawn now to the new positions.
  useEffect(() => {
    const src = mapRef.current?.getSource<GeoJSONSource>(SRC.vehicles);
    if (!src) return;
    const markers = vehicles ?? [];
    const from = posesRef.current;
    const instant = reducedMotion();
    const start = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const t = instant ? 1 : Math.min(1, (now - start) / TWEEN_MS);
      const k = easeInOut(t);
      const poses = new Map<string, MarkerPose>();
      for (const m of markers) {
        const f = from.get(m.id);
        poses.set(m.id, f ? tweenPose(f, m, k) : m); // new buses appear in place
      }
      posesRef.current = poses;
      src.setData(vehicleFeatures(markers, poses) as SourceData);
      if (t < 1) raf = requestAnimationFrame(frame);
    };
    frame(start);
    return () => cancelAnimationFrame(raf);
  }, [vehicles, styleGen]);

  // Delayed live data: fade the buses (honest about their age).
  useEffect(() => {
    const map = mapRef.current;
    if (!map?.getLayer(LAYER.vehicle)) return;
    map.setPaintProperty(LAYER.vehicle, 'icon-opacity', vehiclesStale ? 0.45 : 1);
    map.setPaintProperty(LAYER.vehicle, 'text-opacity', vehiclesStale ? 0.6 : 1);
  }, [vehiclesStale, styleGen]);

  // Fit to new bounds (by value, so live updates don't keep yanking the view).
  const fitKey = boundsKey(fitBounds);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitBounds || fittedRef.current === fitKey) return;
    fittedRef.current = fitKey;
    map.fitBounds(fitBounds, { padding: FIT_PADDING, maxZoom: 16, duration: reducedMotion() ? 0 : 600 });
    // fitKey stands in for fitBounds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  if (failed) {
    return (
      <div className={`flex items-center justify-center bg-ink-100 p-4 text-center text-sm text-ink-500 dark:bg-ink-900 ${className}`}>
        The map can’t be shown on this device ({failed}).
      </div>
    );
  }
  return (
    <div className={`relative ${className}`}>
      {/* h-full, not absolute: maplibre-gl.css sets the container to position: relative. */}
      <div ref={containerRef} className="h-full w-full" />
      {!online && (
        <p className="pointer-events-none absolute left-2 right-14 top-2 rounded-lg bg-white/90 px-2 py-1 text-xs text-ink-600 shadow-sm dark:bg-ink-900/90 dark:text-ink-300">
          Offline: the street map may be missing. Routes and stops still show.
        </p>
      )}
    </div>
  );
}

function setSourceData(map: MlMap | null, id: string, data: object | undefined) {
  map?.getSource<GeoJSONSource>(id)?.setData((data ?? { type: 'FeatureCollection', features: [] }) as SourceData);
}
