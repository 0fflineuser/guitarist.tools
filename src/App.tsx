import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { PracticeProvider } from './state/store';
import { AppShell } from './components/layout/AppShell';

const TodayPage = lazy(() => import('./pages/TodayPage'));
const ExercisesPage = lazy(() => import('./pages/ExercisesPage'));
const TabsPage = lazy(() => import('./pages/TabsPage'));
const SessionPage = lazy(() => import('./pages/SessionPage'));
const CurriculumPage = lazy(() => import('./pages/CurriculumPage'));
const WorkoutsPage = lazy(() => import('./pages/WorkoutsPage'));
const TabBuilderPage = lazy(() => import('./pages/TabBuilderPage'));
const RigBuilderPage = lazy(() => import('./pages/RigBuilderPage'));
const TrackExtractionPage = lazy(() => import('./pages/TrackExtractionPage'));
const ToolsPage = lazy(() => import('./pages/ToolsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

export function App() {
  return (
    <PracticeProvider>
      <AppShell>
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
      </AppShell>
    </PracticeProvider>
  );
}

export default App;
