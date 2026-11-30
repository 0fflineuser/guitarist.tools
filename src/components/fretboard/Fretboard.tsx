import { useEffect, useRef } from 'react';
import { NUM_FRETS, STRING_MIDI_ROOTS } from '../../domain/music';
import type { FretNoteGetter } from '../../domain/caged';
import styles from './Fretboard.module.css';

const STRINGS = [0, 1, 2, 3, 4, 5] as const;
const STRING_LABELS = ['e', 'B', 'G', 'D', 'A', 'E'] as const;
const SINGLE_DOTS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
const FRET_WIDTH_PX = 50;

export interface FretboardProps {
  getNote: FretNoteGetter;
  numFrets?: number;
  focusFret?: number;
  livePosition?: { stringIndex: number; fret: number } | null;
  ariaLabel?: string;
}

/** Keyboard-scrollable 22-fret guitar fretboard synchronized to Studio Precision tokens. */
export function Fretboard({
  getNote,
  numFrets = NUM_FRETS,
  focusFret,
  livePosition = null,
  ariaLabel = 'Interactive guitar fretboard',
}: FretboardProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const frets = Array.from({ length: numFrets + 1 }, (_, i) => i);
  const boardWidth = numFrets * FRET_WIDTH_PX + 48;

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || focusFret === undefined) return;
    const targetPx = Math.max(0, focusFret * FRET_WIDTH_PX - el.clientWidth / 2 + FRET_WIDTH_PX);
    el.scrollTo({ left: targetPx, behavior: 'smooth' });
  }, [focusFret]);

  return (
    <div
      ref={scrollerRef}
      className={styles.scroller}
      role="region"
      tabIndex={0}
      aria-label={ariaLabel}
    >
      <div className={styles.boardFrame} style={{ minInlineSize: `${boardWidth}px` }}>
        <div className={styles.board}>
          <div className={styles.fretsLayer} aria-hidden="true">
            {frets.map((fret) => (
              <div key={fret} className={`${styles.fretSlot} ${fret === 0 ? styles.nutSlot : ''}`}>
                {SINGLE_DOTS.has(fret) && <span className={styles.inlayDot} />}
                {fret === 12 && (
                  <span className={styles.doubleDot}>
                    <span className={styles.inlayDot} />
                    <span className={styles.inlayDot} />
                  </span>
                )}
              </div>
            ))}
          </div>

          <div className={styles.stringsLayer}>
            {STRINGS.map((sIdx) => (
              <div key={sIdx} className={styles.stringRow}>
                <span className={`${styles.stringLine} ${styles[`gauge_${sIdx}`]}`} aria-hidden="true" />
                {frets.map((fret) => {
                  const midi = (STRING_MIDI_ROOTS[sIdx] ?? 40) + fret;
                  const note = getNote(sIdx, fret, midi);
                  const isLive = livePosition !== null && livePosition.stringIndex === sIdx && livePosition.fret === fret;
                  return (
                    <div key={fret} className={`${styles.cell} ${fret === 0 ? styles.openCell : ''}`}>
                      {fret === 0 && !note && (
                        <span className={styles.openLabel} aria-hidden="true">
                          {STRING_LABELS[sIdx]}
                        </span>
                      )}
                      {note && (
                        <span
                          className={[
                            styles.noteDot,
                            styles[`var_${note.variant}`],
                            note.isPentatonic ? styles.pentatonic : '',
                            note.isChordTone ? styles.chordTone : '',
                            note.status === 'hit' ? styles.noteHit : '',
                            note.status === 'wrong' ? styles.noteWrong : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          title={note.title}
                        >
                          {note.label}
                        </span>
                      )}
                      {isLive && <span className={styles.liveHalo} aria-hidden="true" />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        <div className={`${styles.fretNumbers} mono-tabular`} aria-hidden="true">
          {frets.map((fret) => (
            <span key={fret} className={`${styles.fretNum} ${fret === 0 ? styles.openNum : ''}`}>
              {fret === 0 ? '0' : fret}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function FretboardLegend({
  showPentatonic,
  showChord,
  showBluesNote,
}: {
  showPentatonic: boolean;
  showChord: boolean;
  showBluesNote: boolean;
}) {
  return (
    <div className={styles.legend}>
      <span className={styles.legendItem}>
        <span className={`${styles.swatch} ${styles.var_root}`} /> Root
      </span>
      <span className={styles.legendItem}>
        <span className={`${styles.swatch} ${styles.var_scale}`} /> Scale Note
      </span>
      {showBluesNote && (
        <span className={styles.legendItem}>
          <span className={`${styles.swatch} ${styles.var_blue}`} /> Blue Note (b5)
        </span>
      )}
      {showPentatonic && (
        <span className={styles.legendItem}>
          <span className={`${styles.swatch} ${styles.var_scale} ${styles.pentatonic}`} /> Pentatonic
        </span>
      )}
      {showChord && (
        <span className={styles.legendItem}>
          <span className={`${styles.swatch} ${styles.var_scale} ${styles.chordTone}`} /> Triad (1-3-5)
        </span>
      )}
    </div>
  );
}
