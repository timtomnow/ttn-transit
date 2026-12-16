import type {
  Bounds,
  FeatureCollection,
  LineGeometry,
  LineProps,
  PinProps,
  PointGeometry,
  StopProps,
  VehicleMarker,
} from '@/lib/map';

/**
 * Everything the map draws comes in as plain data built by src/lib/map
 * (routeLines, routeStops, stopPins, vehicleMarkers, boundsOf). The map itself
 * computes nothing about transit.
 */
export type TransitMapProps = {
  /** Route shapes (routeLines). */
  lines?: FeatureCollection<LineGeometry, LineProps>;
  /** Stops (routeStops); timepoints are drawn larger and always visible. */
  stops?: FeatureCollection<PointGeometry, StopProps>;
  /** Board / alight pins (stopPins). */
  pins?: FeatureCollection<PointGeometry, PinProps>;
  /** Live buses (vehicleMarkers). They glide to each new position. */
  vehicles?: readonly VehicleMarker[];
  /** Live data is delayed: buses are drawn faded. */
  vehiclesStale?: boolean;
  /** Fit the view to this box whenever its value changes (not on every render). */
  fitBounds?: Bounds | null;
  /** Show the "you are here" button. The position stays on the device. */
  showLocate?: boolean;
  /**
   * Two fingers to pan on touch screens (ctrl + scroll to zoom on desktop), so
   * a map inside a scrolling page doesn't trap the scroll. Set at mount.
   */
  cooperativeGestures?: boolean;
  onStopClick?: (stopId: string) => void;
  onVehicleClick?: (vehicleId: string) => void;
  className?: string;
  /** Accessible name for the map region. */
  label?: string;
};
