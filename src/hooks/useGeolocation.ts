// "Stops near me" (Phase 14): asks the browser for the device's position,
// once per tap. The position stays in memory on the device: never stored,
// never put in the URL, never sent anywhere (plan.md §5.4).

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LatLon } from '@/data/placeTypes';

export type GeoStatus = 'idle' | 'locating' | 'ok' | 'denied' | 'unavailable' | 'error';
export type GeoState = { status: GeoStatus; point?: LatLon; accuracyM?: number };

export function useGeolocation(): GeoState & { request: () => void; reset: () => void } {
  const [state, setState] = useState<GeoState>({ status: 'idle' });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const request = useCallback(() => {
    if (!('geolocation' in navigator) || !window.isSecureContext) {
      setState({ status: 'unavailable' });
      return;
    }
    setState((s) => ({ ...s, status: 'locating' }));
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        alive.current &&
        setState({
          status: 'ok',
          point: [pos.coords.latitude, pos.coords.longitude],
          accuracyM: Math.round(pos.coords.accuracy),
        }),
      (err) =>
        alive.current &&
        setState({
          status: err.code === err.PERMISSION_DENIED ? 'denied' : err.code === err.POSITION_UNAVAILABLE ? 'unavailable' : 'error',
        }),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  }, []);

  const reset = useCallback(() => setState({ status: 'idle' }), []);
  return { ...state, request, reset };
}
