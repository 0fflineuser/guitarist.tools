import { useEffect, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import styles from './AppShell.module.css';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
  desktopOnly?: boolean;
}

interface NavGroup {
  label: string;
  items: readonly NavItem[];
}

const NAV_GROUPS: readonly NavGroup[] = [
  {
    label: 'Practice',
    items: [
      { to: '/', label: 'Today', icon: 'play_circle', end: true },
      { to: '/exercises', label: 'Exercises', icon: 'graphic_eq' },
      { to: '/tabs', label: 'Tabs', icon: 'library_music' },
    ],
  },
  {
    label: 'Training',
    items: [
      { to: '/curriculum', label: 'Curriculum', icon: 'school' },
      { to: '/workouts', label: 'Builder', icon: 'tune' },
    ],
  },
  {
    label: 'Studio',
    items: [
      { to: '/tab-builder', label: 'Tab Builder', icon: 'queue_music' },
      { to: '/rig-builder', label: 'Rig Builder', icon: 'settings_input_component' },
      { to: '/track-extraction', label: 'Track Extraction', icon: 'equalizer', desktopOnly: true },
      { to: '/tools', label: 'Tools', icon: 'straighten' },
      { to: '/settings', label: 'Settings', icon: 'settings' },
    ],
  },
];

const MOBILE_TABS: readonly NavItem[] = [
  ...NAV_GROUPS[0]!.items,
  ...NAV_GROUPS[1]!.items,
];

export function AppShell({ children }: { children: ReactNode }) {
  const { engineBadgeLabel, isDesktopApp } = getRuntimeCapabilities();
  const location = useLocation();
  const isFullWidthStudio = location.pathname === '/track-extraction';

  // Disable the native browser/WebView right-click menu globally across the app.
  // Runs in the bubble phase so components with custom Popover contextual menus
  // (Tab Builder Drive, Tab Builder Measure Bars, Rig Builder Blocks) handle
  // pointerup / onContextMenu first before default suppression.
  useEffect(() => {
    const suppressNativeContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };
    window.addEventListener('contextmenu', suppressNativeContextMenu);
    return () => {
      window.removeEventListener('contextmenu', suppressNativeContextMenu);
    };
  }, []);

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
          <div className={styles.brandCopy}>
            <div className={styles.brandName}>guitarist.tools</div>
            <div className={styles.brandSub}>Std E · 440 Hz</div>
          </div>
        </div>

        <nav className={styles.sideNav}>
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className={styles.navGroup}>
              <div className={styles.navGroupLabel}>{group.label}</div>
              <div className={styles.navGroupList}>
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      `${styles.sideLink} ${isActive ? styles.sideLinkActive : ''}`
                    }
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span className={styles.sideLinkLabel}>{item.label}</span>
                    {item.desktopOnly && !isDesktopApp && (
                      <span className={styles.desktopTag}>Desktop</span>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className={styles.sidebarFooter}>
          <span className={styles.statusDot} aria-hidden="true" />
          <span className="mono-tabular">{engineBadgeLabel}</span>
        </div>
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
              className={({ isActive }) =>
                `${styles.mobileSettingsBtn} ${isActive ? styles.mobileLinkActive : ''}`
              }
              aria-label="Studio tools"
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                straighten
              </span>
            </NavLink>
            <NavLink
              to="/settings"
              className={({ isActive }) =>
                `${styles.mobileSettingsBtn} ${isActive ? styles.mobileLinkActive : ''}`
              }
              aria-label="Settings and backup"
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                settings
              </span>
            </NavLink>
          </div>
        </header>

        <main id="main-content" className={`${styles.main} ${isFullWidthStudio ? styles.mainFluid : ''}`}>
          <div className={`${styles.container} ${isFullWidthStudio ? styles.containerFluid : ''}`}>
            {children}
          </div>
        </main>
      </div>

      <nav className={styles.mobileBar} aria-label="Primary navigation">
        {MOBILE_TABS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `${styles.mobileLink} ${isActive ? styles.mobileLinkActive : ''}`
            }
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
