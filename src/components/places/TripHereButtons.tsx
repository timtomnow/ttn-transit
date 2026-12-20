import { Link } from 'react-router-dom';
import { ArrowDownToDot, ArrowUpFromDot } from 'lucide-react';
import { locToParam, type LocSpec } from '@/lib/suggest';

/**
 * "Trip from here" / "Trip to here" (Phase 15): open Trip by location with
 * this stop, place or your location as the start or the end.
 */
export function TripHereButtons({ at }: { at: LocSpec }) {
  const q = encodeURIComponent(locToParam(at));
  return (
    <div className="grid grid-cols-2 gap-2">
      <Link to={`/trips/new/location?from=${q}`} className="btn-secondary">
        <ArrowUpFromDot size={16} aria-hidden /> Trip from here
      </Link>
      <Link to={`/trips/new/location?to=${q}`} className="btn-secondary">
        <ArrowDownToDot size={16} aria-hidden /> Trip to here
      </Link>
    </div>
  );
}
