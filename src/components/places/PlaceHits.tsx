import { Building2, MapPin, Signpost } from 'lucide-react';
import type { PlaceHit } from '@/lib/places';

/** Place search results: name (and the other name that matched), category · address. */
export function PlaceHits({ hits, onPick }: { hits: readonly PlaceHit[]; onPick: (hit: PlaceHit) => void }) {
  return (
    <ul className="card divide-y divide-ink-100 dark:divide-ink-800">
      {hits.map((h) => {
        const p = h.place;
        const Icon = p.kind === 'street' ? Signpost : /Neighbourhood|Town|City|Village|Community|Area/.test(p.category) ? MapPin : Building2;
        return (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onPick(h)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink-50 dark:hover:bg-ink-800/50"
            >
              <Icon size={18} className="shrink-0 text-ink-400" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {p.name}
                  {h.matched && <span className="font-normal text-ink-500 dark:text-ink-400"> ({h.matched})</span>}
                </span>
                <span className="block truncate text-xs text-ink-500 dark:text-ink-400">
                  {p.category}
                  {p.detail && ` · ${p.detail}`}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
