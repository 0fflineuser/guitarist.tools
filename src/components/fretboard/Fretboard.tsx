import { useEffect, useRef, type CSSProperties } from 'react';
import { NUM_FRETS } from '../../domain/music';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import type { FretNoteGetter } from '../../domain/caged';
import styles from './Fretboard.module.css';

const SINGLE_DOTS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
const FRET_WIDTH_PX = 38;

export interface FretboardProps {
  getNote: FretNoteGetter;
  tuning?: GuitarTuningConfig;
  numFrets?: number;
  focusFret?: number;
  livePosition?: { stringIndex: number; fret: number } | null;
  ariaLabel?: string;
}

/** Keyboard-scrollable 22-fret 6-, 7-, or 8-string guitar fretboard synchronized to Studio Precision tokens. */
export function Fretboard({
  getNote,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  numFrets = NUM_FRETS,
  focusFret,
  livePosition = null,
  ariaLabel = 'Interactive guitar fretboard',
}: FretboardProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const frets = Array.from({ length: numFrets + 1 }, (_, i) => i);
  const stringLabels = getTuningStringLabels(tuning);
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
        <div
          className={styles.board}
          style={{ '--string-count': tuning.stringCount } as CSSProperties}
        >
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
            {stringLabels.map((strLabel, sIdx) => (
              <div key={`${sIdx}-${strLabel}`} className={styles.stringRow}>
                <span className={`${styles.stringLine} ${styles[`gauge_${Math.min(7, sIdx)}`]}`} aria-hidden="true" />
                {frets.map((fret) => {
                  const midi = (tuning.midiNotes[sIdx] ?? 40) + fret;
                  const note = getNote(sIdx, fret, midi);
                  const isLive = livePosition !== null && livePosition.stringIndex === sIdx && livePosition.fret === fret;
                  return (
                    <div key={fret} className={`${styles.cell} ${fret === 0 ? styles.openCell : ''}`}>
                      {fret === 0 && !note && (
                        <span className={styles.openLabel} aria-hidden="true">
                          {strLabel}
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
