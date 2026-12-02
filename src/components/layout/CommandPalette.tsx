import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { resolveActiveTodayWorkout } from '../../domain/todayWorkout';
import { useNavigationGuard } from '../../state/navigationGuard';
import { usePractice } from '../../state/store';
import { useTheme } from '../../state/useTheme';
import { ModalDialog } from '../ui/Primitives';
import styles from './CommandPalette.module.css';

interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  icon: string;
  keywords: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Global Cmd/Ctrl+K quick command palette for keyboard-first navigation and studio actions.
 */
export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { data } = usePractice();
  const { preference, setPreference } = useTheme();
  const { guardAction } = useNavigationGuard();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const id = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const go = (to: string) => {
      onClose();
      guardAction(() => navigate(to));
    };

    const activeToday = resolveActiveTodayWorkout(data);
    const list: PaletteCommand[] = [
      { id: 'nav-today', label: 'Go to Today', group: 'Navigate', icon: 'play_circle', keywords: 'home daily practice', run: () => go('/today') },
      { id: 'nav-exercises', label: 'Go to Exercises', group: 'Navigate', icon: 'graphic_eq', keywords: 'gallop bend legato caged heatmap', run: () => go('/exercises') },
      { id: 'nav-builder', label: 'Go to Routine Builder', group: 'Navigate', icon: 'tune', keywords: 'workouts routines drag drop', run: () => go('/workouts') },
      { id: 'nav-tabs', label: 'Go to Tabs Library', group: 'Navigate', icon: 'queue_music', keywords: 'guitar pro editor pdf musicxml', run: () => go('/tabs') },
      { id: 'nav-stats', label: 'Go to Statistics', group: 'Navigate', icon: 'bar_chart', keywords: 'streak history bpm analytics', run: () => go('/statistics') },
      { id: 'nav-rig', label: 'Go to Rig Builder', group: 'Navigate', icon: 'settings_input_component', keywords: 'amp nam pedalboard stompbox cab ir', run: () => go('/rig-builder') },
      { id: 'nav-songs', label: 'Go to Songs Studio', group: 'Navigate', icon: 'album', keywords: 'stems tracks extraction recording', run: () => go('/track-extraction') },
      { id: 'nav-tools', label: 'Go to Studio Tools', group: 'Navigate', icon: 'straighten', keywords: 'caged fretboard metronome tuner', run: () => go('/tools') },
      { id: 'nav-settings', label: 'Go to Settings', group: 'Navigate', icon: 'settings', keywords: 'tuning backup json theme gemini api', run: () => go('/settings') },
      {
        id: 'act-new-routine',
        label: 'Create New Practice Routine',
        group: 'Action',
        icon: 'add',
        keywords: 'workout builder new',
        run: () => go('/workouts?new=1'),
      },
      {
        id: 'act-theme-toggle',
        label: preference === 'light' ? 'Switch to Dark Appearance' : 'Switch to Light Appearance',
        group: 'Appearance',
        icon: preference === 'light' ? 'dark_mode' : 'light_mode',
        keywords: 'theme color scheme dark light',
        run: () => {
          setPreference(preference === 'light' ? 'dark' : 'light');
          onClose();
        },
      },
    ];

    if (activeToday && activeToday.blocks.length > 0) {
      list.unshift({
        id: 'act-start-today',
        label: `Start Today's Session: ${activeToday.name}`,
        group: 'Action',
        icon: 'play_arrow',
        keywords: 'begin practice run routine',
        run: () => go(`/session/${activeToday.id}`),
      });
    }

    return list;
  }, [data, guardAction, navigate, onClose, preference, setPreference]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(q) ||
        cmd.group.toLowerCase().includes(q) ||
        cmd.keywords.toLowerCase().includes(q),
    );
  }, [commands, query]);

  const safeIdx = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : 0;

  const handleClose = () => {
    setQuery('');
    setActiveIndex(0);
    onClose();
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex((i) => (i + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[safeIdx];
      if (target) {
        setQuery('');
        setActiveIndex(0);
        target.run();
      }
    }
  };

  return (
    <ModalDialog
      open={open}
      title="Quick Command Palette"
      onClose={handleClose}
      footer={
        <div className={styles.hintRow}>
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> Navigate · <kbd>Enter</kbd> Select · <kbd>Esc</kbd> Close
          </span>
          <span>
            <kbd>⌘K</kbd> / <kbd>Ctrl+K</kbd>
          </span>
        </div>
      }
    >
      <div className={styles.searchWrap}>
        <span className="material-symbols-outlined" aria-hidden="true">
          search
        </span>
        <input
          ref={inputRef}
          type="search"
          className={styles.searchInput}
          placeholder="Jump to page or run studio action…"
          aria-label="Filter commands"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleInputKeyDown}
        />
      </div>

      {filtered.length === 0 ? (
        <div className={styles.empty}>No matching pages or actions for &ldquo;{query}&rdquo;.</div>
      ) : (
        <ul className={styles.list} role="listbox" aria-label="Quick commands">
          {filtered.map((cmd, idx) => (
            <li key={cmd.id} role="option" aria-selected={idx === safeIdx}>
              <button
                type="button"
                className={`${styles.itemBtn} ${idx === safeIdx ? styles.itemActive : ''}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  setQuery('');
                  setActiveIndex(0);
                  cmd.run();
                }}
              >
                <span className={styles.itemLeft}>
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {cmd.icon}
                  </span>
                  <span>{cmd.label}</span>
                </span>
                <span className={styles.itemGroup}>{cmd.group}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </ModalDialog>
  );
}
