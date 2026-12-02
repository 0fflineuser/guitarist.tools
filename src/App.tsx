import { Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { getRuntimeCapabilities } from './audio/runtimeCapabilities';
import { PracticeProvider } from './state/store';
import { NavigationGuardProvider } from './state/navigationGuard';
import { AppShell } from './components/layout/AppShell';
import { RouteErrorBoundary } from './components/layout/RouteErrorBoundary';
import { lazyWithRetry } from './utils/lazyWithRetry';

const LandingPage = lazyWithRetry(() => import('./pages/LandingPage'), 'landing');
const TodayPage = lazyWithRetry(() => import('./pages/TodayPage'), 'today');
const ExercisesPage = lazyWithRetry(() => import('./pages/ExercisesPage'), 'exercises');
const SessionPage = lazyWithRetry(() => import('./pages/SessionPage'), 'session');
const WorkoutsPage = lazyWithRetry(() => import('./pages/WorkoutsPage'), 'workouts');
const StatisticsPage = lazyWithRetry(() => import('./pages/StatisticsPage'), 'statistics');
const TabBuilderPage = lazyWithRetry(() => import('./pages/TabBuilderPage'), 'tabs');
const RigBuilderPage = lazyWithRetry(() => import('./pages/RigBuilderPage'), 'rig-builder');
const TrackExtractionPage = lazyWithRetry(() => import('./pages/TrackExtractionPage'), 'track-extraction');
const ToolsPage = lazyWithRetry(() => import('./pages/ToolsPage'), 'tools');
const SettingsPage = lazyWithRetry(() => import('./pages/SettingsPage'), 'settings');

function TabBuilderRedirect() {
  const location = useLocation();
  return <Navigate to={`/tabs${location.search}`} replace />;
}

export function App() {
  const location = useLocation();
  const { isDesktopApp } = getRuntimeCapabilities();
  const isLandingRoute =
    location.pathname === '/welcome' || (!isDesktopApp && location.pathname === '/');

  if (isLandingRoute) {
    return (
      <RouteErrorBoundary resetKey={location.pathname}>
        <Suspense fallback={<div aria-busy="true" style={{ padding: 'var(--space-6)' }}>Loading…</div>}>
          <LandingPage />
        </Suspense>
      </RouteErrorBoundary>
    );
  }

  return (
    <PracticeProvider>
      <NavigationGuardProvider>
        <AppShell>
          <RouteErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<div aria-busy="true" style={{ padding: 'var(--space-6)' }}>Loading…</div>}>
              <Routes>
                <Route path="/" element={<Navigate to="/today" replace />} />
                <Route path="/today" element={<TodayPage />} />
                <Route path="/exercises" element={<ExercisesPage />} />
                <Route path="/workouts" element={<WorkoutsPage />} />
                <Route path="/tabs" element={<TabBuilderPage />} />
                <Route path="/statistics" element={<StatisticsPage />} />
                <Route path="/session/daily" element={<SessionPage />} />
                <Route path="/session/song/:songId/:part" element={<SessionPage />} />
                <Route path="/session/:workoutId" element={<SessionPage />} />
                <Route path="/tab-builder" element={<TabBuilderRedirect />} />
                <Route path="/rig-builder" element={<RigBuilderPage />} />
                <Route path="/track-extraction" element={<TrackExtractionPage />} />
                <Route path="/tools" element={<ToolsPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/today" replace />} />
              </Routes>
            </Suspense>
          </RouteErrorBoundary>
        </AppShell>
      </NavigationGuardProvider>
    </PracticeProvider>
  );
}

export default App;
