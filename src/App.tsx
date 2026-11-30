import { Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { PracticeProvider } from './state/store';
import { AppShell } from './components/layout/AppShell';
import { RouteErrorBoundary } from './components/layout/RouteErrorBoundary';
import { lazyWithRetry } from './utils/lazyWithRetry';

const TodayPage = lazyWithRetry(() => import('./pages/TodayPage'), 'today');
const ExercisesPage = lazyWithRetry(() => import('./pages/ExercisesPage'), 'exercises');
const TabsPage = lazyWithRetry(() => import('./pages/TabsPage'), 'tabs');
const SessionPage = lazyWithRetry(() => import('./pages/SessionPage'), 'session');
const CurriculumPage = lazyWithRetry(() => import('./pages/CurriculumPage'), 'curriculum');
const WorkoutsPage = lazyWithRetry(() => import('./pages/WorkoutsPage'), 'workouts');
const TabBuilderPage = lazyWithRetry(() => import('./pages/TabBuilderPage'), 'tab-builder');
const RigBuilderPage = lazyWithRetry(() => import('./pages/RigBuilderPage'), 'rig-builder');
const TrackExtractionPage = lazyWithRetry(() => import('./pages/TrackExtractionPage'), 'track-extraction');
const ToolsPage = lazyWithRetry(() => import('./pages/ToolsPage'), 'tools');
const SettingsPage = lazyWithRetry(() => import('./pages/SettingsPage'), 'settings');

export function App() {
  const location = useLocation();

  return (
    <PracticeProvider>
      <AppShell>
        <RouteErrorBoundary resetKey={location.pathname}>
          <Suspense fallback={<div aria-busy="true" style={{ padding: 'var(--space-6)' }}>Loading…</div>}>
            <Routes>
              <Route path="/" element={<TodayPage />} />
              <Route path="/exercises" element={<ExercisesPage />} />
              <Route path="/tabs" element={<TabsPage />} />
              <Route path="/session/daily" element={<SessionPage />} />
              <Route path="/session/song/:songId/:part" element={<SessionPage />} />
              <Route path="/session/:workoutId" element={<SessionPage />} />
              <Route path="/curriculum" element={<CurriculumPage />} />
              <Route path="/workouts" element={<WorkoutsPage />} />
              <Route path="/tab-builder" element={<TabBuilderPage />} />
              <Route path="/rig-builder" element={<RigBuilderPage />} />
              <Route path="/track-extraction" element={<TrackExtractionPage />} />
              <Route path="/tools" element={<ToolsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </RouteErrorBoundary>
      </AppShell>
    </PracticeProvider>
  );
}

export default App;
