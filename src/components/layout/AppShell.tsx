import { useEffect, useId, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { formatTuningShortName } from '../../domain/tuning';
import { useNavigationGuard } from '../../state/navigationGuard';
import { usePractice } from '../../state/store';
import { AppToastHost } from '../ui/AppToastHost';
import { CommandPalette } from './CommandPalette';
import styles from './AppShell.module.css';

function BrandLogoMark({ size }: { size: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const bgId = `brand-bg-${uid}`;
  const accentId = `brand-accent-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={styles.brandSvg}
    >
      <defs>
        <linearGradient id={bgId} x1="32" y1="0" x2="32" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#17171f" />
          <stop offset="100%" stopColor="#09090c" />
        </linearGradient>
        <linearGradient id={accentId} x1="32" y1="18" x2="32" y2="45" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9ca5ff" />
          <stop offset="100%" stopColor="#6b77ff" />
        </linearGradient>
      </defs>
      <rect
        x="1"
        y="1"
        width="62"
        height="62"
        rx="15"
        fill={`url(#${bgId})`}
        stroke="#ffffff"
        strokeOpacity="0.16"
        strokeWidth="1.5"
      />
      <path
        d="M32 11.5C20.5 11.5 13.5 16.4 13.5 24.4C13.5 34.4 22.8 47.4 29.7 52.7C31.05 53.75 32.95 53.75 34.3 52.7C41.2 47.4 50.5 34.4 50.5 24.4C50.5 16.4 43.5 11.5 32 11.5Z"
        fill="#191922"
        stroke="#f4f4f5"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
      <rect x="22.2" y="23.5" width="3.8" height="14.5" rx="1.9" fill="#f4f4f5" fillOpacity="0.92" />
      <rect x="30.1" y="18.5" width="3.8" height="24.5" rx="1.9" fill={`url(#${accentId})`} />
      <rect x="38.0" y="23.5" width="3.8" height="14.5" rx="1.9" fill="#f4f4f5" fillOpacity="0.92" />
    </svg>
  );
}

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
      { to: '/workouts', label: 'Builder', icon: 'tune' },
      { to: '/tabs', label: 'Tabs', icon: 'queue_music' },
      { to: '/statistics', label: 'Statistics', icon: 'bar_chart' },
    ],
  },
  {
    label: 'Studio',
    items: [
      { to: '/rig-builder', label: 'Rig Builder', icon: 'settings_input_component' },
      { to: '/track-extraction', label: 'Songs', icon: 'album', desktopOnly: true },
      { to: '/tools', label: 'Tools', icon: 'straighten' },
      { to: '/settings', label: 'Settings', icon: 'settings' },
    ],
  },
];

const MOBILE_TABS: readonly NavItem[] = [...NAV_GROUPS[0]!.items];

const ROUTE_TITLES: ReadonlyArray<{ match: (path: string) => boolean; title: string }> = [
  { match: (p) => p === '/', title: 'Daily Practice · guitarist.tools' },
  { match: (p) => p.startsWith('/exercises'), title: 'Exercises · guitarist.tools' },
  { match: (p) => p.startsWith('/workouts'), title: 'Routine Builder · guitarist.tools' },
  { match: (p) => p.startsWith('/session'), title: 'Practice Session · guitarist.tools' },
  { match: (p) => p.startsWith('/tabs'), title: 'Tabs · guitarist.tools' },
  { match: (p) => p.startsWith('/statistics'), title: 'Statistics · guitarist.tools' },
  { match: (p) => p.startsWith('/rig-builder'), title: 'Rig Builder · guitarist.tools' },
  { match: (p) => p.startsWith('/track-extraction'), title: 'Songs Studio · guitarist.tools' },
  { match: (p) => p.startsWith('/tools'), title: 'Studio Tools · guitarist.tools' },
  { match: (p) => p.startsWith('/settings'), title: 'Settings · guitarist.tools' },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { engineBadgeLabel, isDesktopApp } = getRuntimeCapabilities();
  const { data } = usePractice();
  const location = useLocation();
  const navigate = useNavigate();
  const { hasDirtyGuard, guardAction } = useNavigationGuard();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const tuningShortLabel = formatTuningShortName(data.guitarTuning);
  const isFullWidthStudio =
    location.pathname === '/track-extraction' ||
    location.pathname.startsWith('/session/') ||
    location.pathname.startsWith('/tabs');

  // Keep document.title synchronized with the active SPA route (WCAG 2.4.2)
  useEffect(() => {
    const entry = ROUTE_TITLES.find((r) => r.match(location.pathname));
    document.title = entry ? entry.title : 'guitarist.tools — Studio Precision Practice';
  }, [location.pathname]);

  // Global Cmd/Ctrl+K shortcut for Quick Command Palette
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleGuardedNavClick = (event: ReactMouseEvent<HTMLAnchorElement>, targetTo: string) => {
    if (!hasDirtyGuard) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (location.pathname === targetTo && !location.search) return;
    event.preventDefault();
    guardAction(() => navigate(targetTo));
  };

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

      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true">
            <BrandLogoMark size={30} />
          </span>
          <div className={styles.brandCopy}>
            <div className={styles.brandName}>guitarist.tools</div>
            <div className={styles.brandSub}>{tuningShortLabel} · 440 Hz</div>
          </div>
        </div>

        <button
          type="button"
          className={styles.quickJumpBtn}
          onClick={() => setPaletteOpen(true)}
          aria-label="Open Quick Command Palette (Cmd+K)"
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            search
          </span>
          <span className={styles.quickJumpLabel}>Quick jump…</span>
          <kbd className={styles.quickJumpKbd}>⌘K</kbd>
        </button>

        <nav className={styles.sideNav} aria-label="Primary">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className={styles.navGroup}>
              <div className={styles.navGroupLabel}>{group.label}</div>
              <div className={styles.navGroupList}>
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={(e) => handleGuardedNavClick(e, item.to)}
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
              <BrandLogoMark size={26} />
            </span>
            <span className={styles.brandName}>guitarist.tools</span>
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-1)' }}>
            <NavLink
              to="/rig-builder"
              onClick={(e) => handleGuardedNavClick(e, '/rig-builder')}
              className={({ isActive }) =>
                `${styles.mobileSettingsBtn} ${isActive ? styles.mobileLinkActive : ''}`
              }
              aria-label="Rig Builder"
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                settings_input_component
              </span>
            </NavLink>
            <NavLink
              to="/tools"
              onClick={(e) => handleGuardedNavClick(e, '/tools')}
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
              onClick={(e) => handleGuardedNavClick(e, '/settings')}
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

      <nav className={styles.mobileBar} aria-label="Mobile">
        {MOBILE_TABS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={(e) => handleGuardedNavClick(e, item.to)}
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
      {paletteOpen && <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />}
      <AppToastHost />
    </div>
  );
}
