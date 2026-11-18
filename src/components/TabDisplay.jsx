import { useEffect, useRef, useState } from 'react';
import Button from './shared/Button';
import styles from './TabDisplay.module.css';

const STRINGS = ['e', 'B', 'G', 'D', 'A', 'E'];
const COLUMN_WIDTH = 32;
const LABELS_WIDTH = 40;
const TEXT_ROW_LENGTH = 24;

/** Plain-text tab, e.g. for pasting into a forum post or notes app. */
function toAsciiTab(notes) {
  const blocks = [];
  for (let i = 0; i < notes.length; i += TEXT_ROW_LENGTH) {
    const chunk = notes.slice(i, i + TEXT_ROW_LENGTH);
    const lines = STRINGS.map((name, s) => {
      const cells = chunk.map((n) => {
        const fret = n.stringIndex === s ? String(n.fret) : '';
        return fret.padEnd(2, '-') + '-';
      });
      return `${name}|-${cells.join('')}|`;
    });
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

const TabDisplay = ({ notes = [], onClear, isConnected }) => {
  const containerRef = useRef(null);
  const scrollRef = useRef(null);
  const [notesPerRow, setNotesPerRow] = useState(20);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const measure = () => {
      const available = el.clientWidth - LABELS_WIDTH - 32;
      setNotesPerRow(Math.max(1, Math.floor(available / COLUMN_WIDTH)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Keep the newest notes in view.
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [notes, notesPerRow]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(toAsciiTab(notes));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be unavailable (permissions, insecure context).
    }
  };

  const rows = [];
  for (let i = 0; i < notes.length; i += notesPerRow) rows.push(notes.slice(i, i + notesPerRow));

  return (
    <div className={styles.tabWrapper} ref={containerRef}>
      <div className={styles.tabHeader}>
        <span className="eyebrow">{notes.length} notes</span>
        <div className={styles.actions}>
          <Button variant="secondary" onClick={copy} disabled={notes.length === 0}>
            {copied ? 'Copied' : 'Copy as text'}
          </Button>
          <Button variant="secondary" onClick={onClear} disabled={notes.length === 0}>
            Clear
          </Button>
        </div>
      </div>

      <div className={styles.tabContent} ref={scrollRef}>
        {notes.length === 0 ? (
          <div className={styles.emptyState}>
            {isConnected ? 'Start playing: every note you play is written here as tab.' : 'Connect your guitar from the tools button, then start playing.'}
          </div>
        ) : (
          rows.map((rowNotes, rowIndex) => (
            <div key={rowIndex} className={styles.tabRow}>
              <div className={styles.stringLabels}>
                {STRINGS.map((str) => (
                  <div key={str + rowIndex} className={styles.stringLabel}>
                    {str}
                  </div>
                ))}
              </div>
              <div className={styles.scrollArea}>
                {rowNotes.map((note) => (
                  <div key={note.id} className={styles.tabColumn}>
                    {STRINGS.map((_, stringIndex) => (
                      <div key={stringIndex} className={styles.tabCell}>
                        {note.stringIndex === stringIndex && <span>{note.fret}</span>}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default TabDisplay;
