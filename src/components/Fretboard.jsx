import { useCallback, useEffect, useRef, useState } from 'react';
import { NOTES, NUM_FRETS, STRING_MIDI_ROOTS } from '../utils/musicLogic';
import styles from './Fretboard.module.css';

const STRINGS = [0, 1, 2, 3, 4, 5]; // 1st (high e) on top, like tab
const SINGLE_DOTS = [3, 5, 7, 9, 15, 17, 19, 21];
const FRET_MIN_WIDTH = 52; // px per fret before the board starts to scroll

const VARIANT_CLASS = {
  root: styles.rootNote,
  scale: styles.scaleNote,
  blue: styles.blueNote,
};

/** Tracks horizontal scroll state of an overflowing element. */
function useHorizontalScroll() {
  const ref = useRef(null);
  const [scroll, setScroll] = useState({ scrollable: false, progress: 0, thumb: 40, left: false, right: false });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setScroll({
      scrollable: max > 1,
      progress: max > 0 ? (el.scrollLeft / max) * 100 : 0,
      thumb: Math.max(40, Math.min(el.clientWidth / 3, (el.clientWidth * el.clientWidth) / el.scrollWidth)),
      left: el.scrollLeft > 10,
      right: max - el.scrollLeft > 10,
    });
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    update();
    el.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [update]);

  const scrollTo = (percent) => {
    const el = ref.current;
    if (el) el.scrollLeft = (percent / 100) * (el.scrollWidth - el.clientWidth);
  };

  return { ref, scroll, scrollTo };
}

/**
 * Data-driven fretboard.
 *
 * `getNote(stringIndex, fret, midiNote)` returns `null` for an empty position or
 * `{ label, variant: 'root' | 'scale' | 'blue', pentatonic?, chord?, result?: 'correct' | 'incorrect', title? }`.
 * `livePosition` (`{ stringIndex, fret }`) marks the note currently being played.
 */
const Fretboard = ({ getNote, numFrets = NUM_FRETS, livePosition = null, ariaLabel = 'Fretboard' }) => {
  const { ref, scroll, scrollTo } = useHorizontalScroll();
  const frets = Array.from({ length: numFrets + 1 }, (_, i) => i);
  const minWidth = numFrets * FRET_MIN_WIDTH + 40;

  return (
    <div
      className={`${styles.fretboardOuter} ${scroll.left ? styles.showLeftFade : ''} ${scroll.right ? styles.showRightFade : ''}`}
    >
      <div ref={ref} className={styles.fretboardContainer}>
        <div className={styles.fretboard} style={{ minWidth }} role="img" aria-label={ariaLabel}>
          <div className={styles.fretsBg}>
            {frets.map((f) => (
              <div key={f} className={`${styles.fretBg} ${f === 0 ? styles.nut : ''}`}>
                {SINGLE_DOTS.includes(f) && <div className={styles.dot} />}
                {f === 12 && <div className={`${styles.dot} ${styles.doubleDot}`} />}
              </div>
            ))}
          </div>

          <div className={styles.stringsContainer}>
            {STRINGS.map((sIndex) => (
              <div key={sIndex} className={styles.guitarString}>
                {frets.map((f) => {
                  const midiNote = STRING_MIDI_ROOTS[sIndex] + f;
                  const note = getNote(sIndex, f, midiNote);
                  const isLive = livePosition && livePosition.stringIndex === sIndex && livePosition.fret === f;
                  const classes = note
                    ? [
                        styles.noteCircle,
                        VARIANT_CLASS[note.variant] || styles.scaleNote,
                        note.pentatonic && styles.pentatonicShadow,
                        note.chord && styles.chordHighlight,
                        note.result === 'correct' && styles.correctNote,
                        note.result === 'incorrect' && styles.incorrectNote,
                      ]
                        .filter(Boolean)
                        .join(' ')
                    : '';

                  return (
                    <div key={f} className={`${styles.fretCell} ${f === 0 ? styles.openStringCell : ''}`}>
                      {note && (
                        <div className={classes} title={note.title || `${NOTES[midiNote % 12]} · fret ${f}`}>
                          {note.label}
                        </div>
                      )}
                      {isLive && <div className={styles.livePulse} />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <div className={styles.fretNumbers} style={{ minWidth }}>
          {frets.map((f) => (
            <div key={f} className={styles.fretNum}>
              {f}
            </div>
          ))}
        </div>
      </div>
      {scroll.scrollable && (
        <div className={styles.scrollControlContainer}>
          <input
            type="range"
            min="0"
            max="100"
            step="0.1"
            value={scroll.progress}
            onChange={(e) => scrollTo(parseFloat(e.target.value))}
            className={styles.scrollSlider}
            style={{ '--thumb-width': `${scroll.thumb}px` }}
            aria-label="Scroll fretboard"
          />
        </div>
      )}
    </div>
  );
};

export default Fretboard;
