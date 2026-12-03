import { ModalDialog } from '../ui/Primitives';
import styles from './TabBuilder.module.css';

interface ShortcutGroup {
  readonly title: string;
  readonly items: readonly { readonly keys: string; readonly label: string }[];
}

const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: 'Navigation & Selection',
    items: [
      { keys: '↑ ↓ ← →', label: 'Move cursor across strings & beats' },
      { keys: 'Shift + ← →', label: 'Extend note/bar range selection' },
      { keys: 'Tab / Shift+Tab', label: 'Jump to next / previous measure' },
      { keys: 'Home / End', label: 'Start / end of measure (⌘ for song)' },
      { keys: '⌘A', label: 'Select entire score' },
      { keys: 'Esc', label: 'Clear active selection' },
    ],
  },
  {
    title: 'Note Entry & Rhythm',
    items: [
      { keys: '0 – 9', label: 'Type fret (0–24, two-digit buffer)' },
      { keys: '+ / -', label: 'Lengthen / shorten note duration (1/1 – 1/32)' },
      { keys: '. / Shift+.', label: 'Dotted (1.5×) / Double-dotted (1.75×)' },
      { keys: '/', label: 'Toggle triplet subdivision (3)' },
      { keys: 'R', label: 'Insert rest & advance cursor' },
      { keys: 'L', label: 'Tie note sustain (⌒)' },
      { keys: 'Backspace / Del', label: 'Clear note or selected range' },
    ],
  },
  {
    title: 'Guitar Pro 8 Articulations',
    items: [
      { keys: 'H / P', label: 'Smart Hammer-On / Pull-Off (auto-infers H vs P)' },
      { keys: 'B / Shift+B', label: 'Bend / Whammy bar dive' },
      { keys: 'S / Shift+S', label: 'Slide / Staccato (·)' },
      { keys: 'V / Shift+V', label: 'Vibrato / Wide vibrato' },
      { keys: 'T / G', label: 'Tapping (T) / Grace note (G)' },
      { keys: 'M', label: 'Palm Mute (P.M.)' },
      { keys: 'X / O / I', label: 'Dead note / Ghost note / Let Ring' },
      { keys: '; / Shift+;', label: 'Accent (>) / Heavy Accent Marcato (^)' },
      { keys: 'Y or N / K', label: 'Natural (<12>) / Pinch (P.H.) harmonic' },
      { keys: 'A', label: 'Auto-detect / toggle chord name at beat' },
    ],
  },
  {
    title: 'Score Tools, Validation & Playback',
    items: [
      { keys: '⌘E or ⌘K', label: 'Open Guitar Pro Command Palette (all 50+ tools)' },
      { keys: 'F4', label: 'Check Score & Bar Durations Inspector' },
      { keys: 'Space', label: 'Play / Pause from cursor or selection' },
      { keys: '⌘C / ⌘X / ⌘V', label: 'Copy / Cut / Paste note steps' },
      { keys: '⌘Z / ⇧⌘Z / ⌘Y', label: 'Undo / Redo' },
      { keys: '⌥↑ / ⌥↓', label: 'Shift note to adjacent string (same pitch)' },
      { keys: '⇧⌥↑ / ⇧⌥↓', label: 'Transpose ±1 semitone (smart string re-voicing)' },
      { keys: 'Insert', label: 'Ripple insert empty beat in bar' },
      { keys: '⌘Enter / ⌘D', label: 'Insert new bar / Duplicate current bar' },
      { keys: '[ / ]', label: 'Toggle Repeat Start (|:) / End (:|)' },
      { keys: '⇧M / ⇧T', label: 'Edit bar section label / Beat annotation' },
    ],
  },
];

export function TabShortcutsModal({
  open,
  onClose,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  return (
    <ModalDialog open={open} title="Guitar Pro 8 Keyboard Shortcuts" onClose={onClose} size="xl">
      <div className={styles.shortcutsGrid}>
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group.title} className={styles.shortcutGroup}>
            <h3 className={styles.shortcutGroupTitle}>{group.title}</h3>
            <dl className={styles.shortcutList}>
              {group.items.map((item) => (
                <div key={item.keys} className={styles.shortcutRow}>
                  <dt>
                    <kbd>{item.keys}</kbd>
                  </dt>
                  <dd>{item.label}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className={styles.shortcutsFooterNote}>
        Rare effects &amp; structural tools (Artificial/Tapped/Semi harmonics, Brush/Arpeggio/Rasgueado,
        Tremolo Pick, Trill, Fades, Dynamics ppp–fff, Roadmaps, Swing, Capo, Bar Arranger, Double/Halve
        Durations) intentionally have no single-key shortcuts to avoid accidental triggers — access them
        via <strong>Effects ▾</strong>, <strong>Tools ▾</strong>, or the <strong>⌘E Command Palette</strong>.
      </p>
    </ModalDialog>
  );
}
