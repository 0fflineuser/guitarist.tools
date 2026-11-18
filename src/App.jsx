import { lazy, Suspense, useEffect } from 'react';
import { Routes, Route, Navigate, NavLink, useLocation } from 'react-router-dom';
import SideNav from './components/SideNav';
import ToolsMenuWidget from './components/ToolsMenuWidget';
import { findSection } from './sections';
import styles from './App.module.css';

// Each mode is its own chunk so the first load only pays for the current page.
const ExploreMode = lazy(() => import('./components/ExploreMode'));
const PracticeMode = lazy(() => import('./components/PracticeMode'));
const PlayMode = lazy(() => import('./components/PlayMode'));
const RhythmMode = lazy(() => import('./components/RhythmMode'));
const LegatoMode = lazy(() => import('./components/LegatoMode'));
const BluesCoach = lazy(() => import('./components/BluesCoach'));
const TabTrainer = lazy(() => import('./components/TabTrainer'));

function App() {
  const { pathname } = useLocation();
  const section = findSection(pathname);

  useEffect(() => {
    document.title = `${section.title} · guitarist.tools`;
  }, [section]);

  return (
    <div className={styles.appLayout}>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <SideNav />
      <div className={styles.appMain}>
        <div className={styles.appContainer}>
          <header className={styles.appHeader}>
            <div className={styles.headerText}>
              <h1>{section.title}</h1>
              <p>{section.description}</p>
            </div>
            {section.tabs && (
              <nav className={styles.tabs} aria-label={`${section.title} views`}>
                {section.tabs.map((tab) => (
                  <NavLink
                    key={tab.to}
                    to={tab.to}
                    className={({ isActive }) => `${styles.tabBtn} ${isActive ? styles.active : ''}`}
                  >
                    {tab.label}
                  </NavLink>
                ))}
              </nav>
            )}
          </header>

          <main id="main" className={styles.mainContent}>
            <Suspense fallback={<div className={styles.loading} aria-busy="true" />}>
              <Routes>
                <Route path="/explore" element={<ExploreMode />} />
                <Route path="/practice" element={<PracticeMode />} />
                <Route path="/rhythm" element={<RhythmMode />} />
                <Route path="/legato" element={<LegatoMode />} />
                <Route path="/blues" element={<BluesCoach />} />
                <Route path="/tabs" element={<TabTrainer />} />
                <Route path="/play/*" element={<PlayMode />} />
                <Route path="*" element={<Navigate to="/explore" replace />} />
              </Routes>
            </Suspense>
          </main>
        </div>
      </div>
      <ToolsMenuWidget />
    </div>
  );
}

export default App;
