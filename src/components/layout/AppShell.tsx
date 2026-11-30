import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import styles from './AppShell.module.css';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
}

const DESKTOP_NAV: readonly NavItem[] = [
  { to: '/', label: 'Today', icon: 'play_circle', end: true },
  { to: '/exercises', label: 'Exercises', icon: 'graphic_eq' },
  { to: '/tabs', label: 'Tabs', icon: 'library_music' },
  { to: '/curriculum', label: 'Curriculum', icon: 'school' },
  { to: '/workouts', label: 'Builder', icon: 'tune' },
  { to: '/tools', label: 'Tools', icon: 'straighten' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];

const MOBILE_TABS: readonly NavItem[] = DESKTOP_NAV.slice(0, 5);

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.shell}>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      <aside className={styles.sidebar} aria-label="Primary navigation">
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true">
            <span className="material-symbols-outlined">graphic_eq</span>
          </span>
          <div>
            <div className={styles.brandName}>guitarist.tools</div>
            <div className={styles.brandSub}>Studio Precision · Std E</div>
          </div>
        </div>

        <nav className={styles.sideNav}>
          {DESKTOP_NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `${styles.sideLink} ${isActive ? styles.sideLinkActive : ''}`}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {item.icon}
              </span>
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className={styles.contentColumn}>
        <header className={styles.mobileHeader}>
          <div className={styles.mobileBrand}>
            <span className={styles.brandMarkSm} aria-hidden="true">
              <span className="material-symbols-outlined">graphic_eq</span>
            </span>
            <span className={styles.brandName}>guitarist.tools</span>
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-1)' }}>
            <NavLink
              to="/tools"
              className={({ isActive }) => `${styles.mobileSettingsBtn} ${isActive ? styles.mobileLinkActive : ''}`}
              aria-label="Studio tools"
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                straighten
              </span>
            </NavLink>
            <NavLink
              to="/settings"
              className={({ isActive }) => `${styles.mobileSettingsBtn} ${isActive ? styles.mobileLinkActive : ''}`}
              aria-label="Settings and backup"
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                settings
              </span>
            </NavLink>
          </div>
        </header>

        <main id="main-content" className={styles.main}>
          <div className={styles.container}>{children}</div>
        </main>
      </div>

      <nav className={styles.mobileBar} aria-label="Primary navigation">
        {MOBILE_TABS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => `${styles.mobileLink} ${isActive ? styles.mobileLinkActive : ''}`}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {item.icon}
            </span>
            <span className={styles.mobileLabel}>{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
