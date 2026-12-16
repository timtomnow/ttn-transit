import { Navigate, Outlet } from 'react-router-dom';
import { useSettings } from '@/db/repo';

/** Sends first-time users to Welcome until they pick guest (or, in Phase 10, login). */
export function RequireMode() {
  const settings = useSettings();
  if (settings === undefined) return null; // loading (one IndexedDB read)
  if (!settings.mode) return <Navigate to="/welcome" replace />;
  return <Outlet />;
}
