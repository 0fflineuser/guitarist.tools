import { NavLink, useLocation } from 'react-router-dom';
import { SECTIONS, findSection } from '../sections';
import { useTheme } from '../utils/theme';
import styles from './SideNav.module.css';

const SideNav = () => {
  const { pathname } = useLocation();
  const current = findSection(pathname);
  const [theme, toggleTheme] = useTheme();
  const nextTheme = theme === 'light' ? 'Dark' : 'Light';

  return (
    <nav className={styles.sidenav} aria-label="Main">
      <div className={styles.navProfile}>
        <span className={styles.navLogoText}>guitarist.tools</span>
      </div>
      <div className={styles.navLinks}>
        {SECTIONS.map((section) => (
          <NavLink
            key={section.to}
            to={section.to}
            className={`${styles.navItem} ${section === current ? styles.active : ''}`}
            aria-current={section === current ? 'page' : undefined}
            title={section.title}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {section.icon}
            </span>
            <span>{section.title}</span>
          </NavLink>
        ))}
      </div>

      <div className={styles.navFooter}>
        <button className={styles.navItem} onClick={toggleTheme} title={`${nextTheme} mode`}>
          <span className="material-symbols-outlined" aria-hidden="true">
            {theme === 'light' ? 'dark_mode' : 'light_mode'}
          </span>
          <span>{nextTheme} mode</span>
        </button>
      </div>
    </nav>
  );
};

export default SideNav;
