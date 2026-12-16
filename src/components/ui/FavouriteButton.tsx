import { Star } from 'lucide-react';
import { toggleFavouriteRoute } from '@/db/repo';

/** One-tap star to add or remove a favourite route. */
export function FavouriteButton({
  routeId,
  routeName,
  on,
  size = 20,
}: {
  routeId: string;
  /** For the screen-reader label, e.g. "route 5". */
  routeName: string;
  on: boolean;
  size?: number;
}) {
  return (
    <button
      type="button"
      onClick={() => void toggleFavouriteRoute(routeId)}
      aria-pressed={on}
      aria-label={on ? `Remove ${routeName} from favourites` : `Add ${routeName} to favourites`}
      title={on ? 'Remove from favourites' : 'Add to favourites'}
      className="-m-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-400 transition hover:bg-ink-100 active:scale-90 dark:hover:bg-ink-800"
    >
      <Star
        size={size}
        className={on ? 'fill-amber-400 text-amber-500' : ''}
        strokeWidth={on ? 1.5 : 2}
      />
    </button>
  );
}
