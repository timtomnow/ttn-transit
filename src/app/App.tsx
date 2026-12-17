import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { PwaUpdater } from '@/components/PwaUpdater';
import { ThemeProvider } from './theme';
import { RequireMode } from './RequireMode';
import { AuthProvider } from './auth';
import { AccountSync } from './AccountSync';
import { UsageCounter } from './UsageCounter';
import { Login } from '@/pages/Login';
import { Privacy, Terms } from '@/pages/Legal';
import { Welcome } from '@/pages/Welcome';
import { Home } from '@/pages/Home';
import { Explore } from '@/pages/Explore';
import { RouteDetail } from '@/pages/RouteDetail';
import { StopDetail } from '@/pages/StopDetail';
import { Trips } from '@/pages/Trips';
import { TripWizard } from '@/pages/TripWizard';
import { TripDetail } from '@/pages/TripDetail';
import { Settings } from '@/pages/Settings';
import { About } from '@/pages/About';
import { Admin } from '@/pages/Admin';
import { DevRealtime } from '@/pages/DevRealtime';
import { DevMap } from '@/pages/DevMap';
import { useSettings } from '@/db/repo';
import { applyAccent } from '@/lib/accent';

export function App() {
  // The DB is the source of truth for the accent. The inline script in
  // index.html already applied the localStorage mirror; this covers a fresh
  // device, cleared storage, and an accent synced from another device.
  const accent = useSettings()?.accentColor;
  useEffect(() => {
    if (accent) applyAccent(accent);
  }, [accent]);

  return (
    <ThemeProvider>
      <AuthProvider>
        <PwaUpdater />
        <AccountSync />
        <UsageCounter />
        <Routes>
          <Route path="/welcome" element={<Welcome />} />
          {/* Reachable before choosing guest / login. */}
          <Route element={<AppShell />}>
            <Route path="/login" element={<Login />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/privacy" element={<Privacy />} />
          </Route>
          <Route element={<RequireMode />}>
            <Route element={<AppShell />}>
              <Route index element={<Home />} />
              <Route path="/explore" element={<Explore />} />
              <Route path="/explore/route/:routeId" element={<RouteDetail />} />
              <Route path="/explore/stop/:stopId" element={<StopDetail />} />
              <Route path="/trips" element={<Trips />} />
              <Route path="/trips/new" element={<TripWizard />} />
              <Route path="/trips/:id" element={<TripDetail />} />
              <Route path="/trips/:id/edit" element={<TripWizard />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/about" element={<About />} />
              {/* Phase 10B: anonymous counts for the admin; not in the nav. */}
              <Route path="/admin" element={<Admin />} />
              {/* Developer check page (Phase 4); not in the nav. */}
              <Route path="/dev/realtime" element={<DevRealtime />} />
              {/* Developer check page (Phase 5): the map foundation. */}
              <Route path="/dev/map" element={<DevMap />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Route>
        </Routes>
      </AuthProvider>
    </ThemeProvider>
  );
}
