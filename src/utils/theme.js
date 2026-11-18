import { useEffect, useState } from 'react';

const STORAGE_KEY = 'theme';
const LIGHT_CLASS = 'light-mode';

function getStoredTheme() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function applyTheme(theme) {
  const root = document.documentElement;
  root.classList.toggle(LIGHT_CLASS, theme === 'light');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f3f4f6' : '#000000');
}

const systemQuery = () => window.matchMedia('(prefers-color-scheme: light)');

// The initial class is applied by an inline script in index.html to avoid a flash
// of the wrong theme. This hook keeps React in sync and follows the OS setting
// until the user explicitly picks a theme.
export function useTheme() {
  const [theme, setTheme] = useState(() =>
    document.documentElement.classList.contains(LIGHT_CLASS) ? 'light' : 'dark'
  );

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const query = systemQuery();
    const onChange = (e) => {
      if (!getStoredTheme()) setTheme(e.matches ? 'light' : 'dark');
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore
    }
    setTheme(next);
  };

  return [theme, toggleTheme];
}
