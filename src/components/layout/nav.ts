import { Home, Map, Bookmark, Settings, type LucideIcon } from 'lucide-react';

export type NavEntry = { to: string; label: string; icon: LucideIcon; end?: boolean };

/** Single source of truth for navigation, shared by Sidebar and BottomNav. */
export const NAV: NavEntry[] = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/explore', label: 'Explore', icon: Map },
  { to: '/trips', label: 'Trips', icon: Bookmark },
  { to: '/settings', label: 'Settings', icon: Settings },
];
