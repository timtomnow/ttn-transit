import type { RouteInfo } from '@/data/types';
import { readableTextColor } from '@/lib/color';

/** Route number badge in the route's official colour (from GTFS route_color). */
export function RouteChip({
  route,
  size = 'md',
}: {
  route: Pick<RouteInfo, 'short' | 'color' | 'textColor'>;
  size?: 'sm' | 'md' | 'lg';
}) {
  const sizes = {
    sm: 'min-w-[2rem] h-6 px-1.5 text-xs rounded-md',
    md: 'min-w-[2.75rem] h-8 px-2 text-sm rounded-lg',
    lg: 'min-w-[3.5rem] h-11 px-2.5 text-lg rounded-xl',
  };
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center font-bold tabular-nums ${sizes[size]}`}
      style={{
        backgroundColor: `#${route.color}`,
        color: `#${readableTextColor(route.color, route.textColor)}`,
      }}
    >
      {route.short}
    </span>
  );
}
