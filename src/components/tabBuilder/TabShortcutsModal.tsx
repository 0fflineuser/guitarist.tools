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
      { keys: '+ / -', label: 'Lengthen / shorten note duration' },
      { keys: '.', label: 'Toggle dotted note (1.5×)' },
      { keys: '/', label: 'Toggle triplet subdivision (3)' },
      { keys: 'R', label: 'Insert rest & advance cursor' },
      { keys: 'Backspace / Del', label: 'Clear note or selected range' },
    ],
  },
  {
    title: 'Guitar Pro Articulations',
    items: [
      { keys: 'H / P', label: 'Hammer-on / Pull-off' },
      { keys: 'B / S / V', label: 'Bend / Slide / Vibrato' },
      { keys: 'M', label: 'Palm Mute (P.M.)' },
      { keys: 'L or T', label: 'Tie note sustain (⌒)' },
      { keys: 'X', label: 'Dead / muted note (X)' },
      { keys: 'O', label: 'Ghost note (soft velocity)' },
      { keys: 'I', label: 'Let ring (extended sustain)' },
      { keys: 'A', label: 'Accent (>)' },
      { keys: 'N / K', label: 'Natural (<12>) / Pinch (P.H.) harmonic' },
    ],
  },
  {
    title: 'Measures, Editing & Playback',
    items: [
      { keys: 'Space', label: 'Play / Pause from cursor or selection' },
      { keys: '⌘C / ⌘X / ⌘V', label: 'Copy / Cut / Paste note steps' },
      { keys: '⌘Z / ⇧⌘Z / ⌘Y', label: 'Undo / Redo' },
      { keys: '⌥↑ / ⌥↓', label: 'Shift note to adjacent string (same pitch)' },
      { keys: '⇧⌥↑ / ⇧⌥↓', label: 'Transpose note or selection ±1 semitone' },
      { keys: '⌘Enter / Insert', label: 'Insert new bar after cursor' },
      { keys: '⌘D', label: 'Duplicate current bar' },
      { keys: '[ / ]', label: 'Toggle Repeat Start (|:) / End (:|)' },
      { keys: '⇧M', label: 'Edit section marker label on current bar' },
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
    <ModalDialog open={open} title="Guitar Pro Keyboard Shortcuts" onClose={onClose} size="xl">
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
    </ModalDialog>
  );
}
