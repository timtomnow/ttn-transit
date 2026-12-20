import { LocateFixed, MapPin, Signpost } from 'lucide-react';
import type { RouteInfo, StopInfo } from '@/data/types';
import { PlaceStopSearch } from '@/components/places/PlaceStopSearch';
import { GeoMessage } from '@/components/places/NearMeButton';
import type { GeoStatus } from '@/hooks/useGeolocation';
import type { LocSpec } from '@/lib/suggest';

/** What an end resolved to, for display. */
export type ResolvedLoc = { name: string; detail?: string; kind: LocSpec['kind'] | 'street' };

/**
 * One end of a "Trip by location": the chosen stop, place or your location
 * (with Change), or a search box plus "My location" to choose one.
 */
export function LocationField({
  label,
  value,
  resolved,
  geoStatus,
  stops,
  routeById,
  onChange,
}: {
  label: 'From' | 'To';
  value?: LocSpec;
  resolved?: ResolvedLoc;
  geoStatus: GeoStatus;
  stops: readonly StopInfo[];
  routeById: ReadonlyMap<string, RouteInfo>;
  onChange: (v: LocSpec | undefined) => void;
}) {
  const Icon = resolved?.kind === 'me' ? LocateFixed : resolved?.kind === 'street' ? Signpost : MapPin;
  return (
    <section className="card space-y-2 p-4" aria-label={label}>
      <h3 className="label">
        {label} · {label === 'From' ? 'A' : 'B'} on the map
      </h3>
      {value ? (
        <>
          <div className="flex items-center gap-3">
            <Icon size={18} className="shrink-0 text-accent" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{resolved?.name ?? 'Loading…'}</span>
              {resolved?.detail && (
                <span className="block truncate text-xs text-ink-500 dark:text-ink-400">{resolved.detail}</span>
              )}
            </span>
            <button type="button" className="btn-ghost shrink-0 px-3" onClick={() => onChange(undefined)}>
              Change
            </button>
          </div>
          {value.kind === 'me' && <GeoMessage status={geoStatus} />}
        </>
      ) : (
        <PlaceStopSearch
          stops={stops}
          routeById={routeById}
          placeholder="Place or stop"
          label={label === 'From' ? 'Search where you start' : 'Search where you’re going'}
          onStop={(s) => onChange({ kind: 'stop', id: s.id })}
          onPlace={(p) => onChange({ kind: 'place', id: p.id })}
          aside={
            <button
              type="button"
              className="btn-secondary shrink-0"
              onClick={() => onChange({ kind: 'me' })}
              aria-label={`${label}: my location`}
            >
              <LocateFixed size={16} aria-hidden /> Me
            </button>
          }
        />
      )}
    </section>
  );
}
