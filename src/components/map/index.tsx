// Public entry for the map. MapLibre (~1 MB) is only downloaded when a map
// is actually rendered: always import { TransitMap } from here, never
// './TransitMap' directly.

import { Component, lazy, Suspense, type ReactNode } from 'react';
import type { TransitMapProps } from './types';

export type { TransitMapProps } from './types';

const LazyMap = lazy(() => import('./TransitMap'));

function Placeholder({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={`flex items-center justify-center bg-ink-100 text-sm text-ink-500 dark:bg-ink-900 dark:text-ink-400 ${className ?? ''}`}
    >
      {children}
    </div>
  );
}

/** If the map chunk can't load (e.g. offline before it was cached), say so instead of crashing the page. */
class MapErrorBoundary extends Component<{ className?: string; children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    if (this.state.error) return <Placeholder className={this.props.className}>Map unavailable right now.</Placeholder>;
    return this.props.children;
  }
}

export function TransitMap(props: TransitMapProps) {
  return (
    <MapErrorBoundary className={props.className}>
      <Suspense fallback={<Placeholder className={`animate-pulse ${props.className ?? ''}`}>Loading map…</Placeholder>}>
        <LazyMap {...props} />
      </Suspense>
    </MapErrorBoundary>
  );
}
