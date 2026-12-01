import { useEffect, useRef, type CSSProperties } from 'react';
import { NUM_FRETS } from '../../domain/music';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import type { FretNote, FretNoteGetter } from '../../domain/caged';
import styles from './Fretboard.module.css';

const SINGLE_DOTS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
const FRET_WIDTH_PX = 38;

export interface FretboardProps {
  getNote: FretNoteGetter;
  tuning?: GuitarTuningConfig;
  numFrets?: number;
  focusFret?: number;
  activeFretWindow?: readonly [number, number] | null;
  livePosition?: { stringIndex: number; fret: number } | null;
  ariaLabel?: string;
}

function resolveNoteDotClasses(note: FretNote): string {
  const classes = [styles.noteDot];

  if (note.heatTone && note.heatLevel !== undefined) {
    const prefix = note.heatTone === 'outside' ? 'heatOut_' : 'heatIn_';
    classes.push(styles[`${prefix}${note.heatLevel}`] ?? '');
    if (note.variant === 'root') classes.push(styles.heatRootRing);
  } else {
    classes.push(styles[`var_${note.variant}`] ?? '');
    if (note.isPentatonic) classes.push(styles.pentatonic);
    if (note.isChordTone) classes.push(styles.chordTone);
    if (note.status === 'hit') classes.push(styles.noteHit);
    if (note.status === 'wrong') classes.push(styles.noteWrong);
  }

  return classes.filter(Boolean).join(' ');
}

/** Keyboard-scrollable 22-fret 6-, 7-, or 8-string guitar fretboard synchronized to Studio Precision tokens. */
export function Fretboard({
  getNote,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  numFrets = NUM_FRETS,
  focusFret,
  activeFretWindow = null,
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
            {frets.map((fret) => {
              const inWindow =
                activeFretWindow !== null && fret >= activeFretWindow[0] && fret <= activeFretWindow[1];
              return (
                <div
                  key={fret}
                  className={[
                    styles.fretSlot,
                    fret === 0 ? styles.nutSlot : '',
                    inWindow ? styles.fretInWindow : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {SINGLE_DOTS.has(fret) && <span className={styles.inlayDot} />}
                  {fret === 12 && (
                    <span className={styles.doubleDot}>
                      <span className={styles.inlayDot} />
                      <span className={styles.inlayDot} />
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <div className={styles.stringsLayer}>
            {stringLabels.map((strLabel, sIdx) => (
              <div key={`${sIdx}-${strLabel}`} className={styles.stringRow}>
                <span className={`${styles.stringLine} ${styles[`gauge_${Math.min(7, sIdx)}`]}`} aria-hidden="true" />
                {frets.map((fret) => {
                  const midi = (tuning.midiNotes[sIdx] ?? 40) + fret;
                  const note = getNote(sIdx, fret, midi);
                  const isLive =
                    livePosition !== null && livePosition.stringIndex === sIdx && livePosition.fret === fret;
                  const tooltipBelow = sIdx === 0;
                  return (
                    <div key={fret} className={`${styles.cell} ${fret === 0 ? styles.openCell : ''}`}>
                      {fret === 0 && !note && (
                        <span className={styles.openLabel} aria-hidden="true">
                          {strLabel}
                        </span>
                      )}
                      {note && (
                        <span
                          className={`${styles.noteWrap} ${note.tooltipDetail ? styles.noteInteractive : ''}`}
                          tabIndex={note.tooltipDetail ? 0 : undefined}
                          aria-label={note.tooltipDetail ?? note.title}
                        >
                          <span className={resolveNoteDotClasses(note)} title={note.title}>
                            {note.label}
                          </span>
                          {note.tooltipDetail && (
                            <span
                              role="tooltip"
                              className={`${styles.noteTooltip} ${tooltipBelow ? styles.noteTooltipBelow : styles.noteTooltipAbove}`}
                            >
                              {note.tooltipDetail}
                            </span>
                          )}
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
          {frets.map((fret) => {
            const inWindow =
              activeFretWindow !== null && fret >= activeFretWindow[0] && fret <= activeFretWindow[1];
            return (
              <span
                key={fret}
                className={[
                  styles.fretNum,
                  fret === 0 ? styles.openNum : '',
                  inWindow ? styles.fretNumActive : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {fret === 0 ? '0' : fret}
              </span>
            );
          })}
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

/** Legend for Scale Heatmap density tiers (in-scale cool-to-hot ramp + outside-scale crimson ramp). */
export function FretboardHeatmapLegend() {
  return (
    <div className={styles.legend}>
      <span className={styles.legendItem}>
        <span className={`${styles.swatch} ${styles.heatIn_0}`} /> Unplayed Scale
      </span>
      <span className={styles.legendItem}>
        <span className={styles.heatRamp} aria-hidden="true">
          <span className={`${styles.swatch} ${styles.heatIn_1}`} />
          <span className={`${styles.swatch} ${styles.heatIn_2}`} />
          <span className={`${styles.swatch} ${styles.heatIn_3}`} />
          <span className={`${styles.swatch} ${styles.heatIn_4}`} />
          <span className={`${styles.swatch} ${styles.heatIn_5}`} />
        </span>
        In-Scale Density (Low → High)
      </span>
      <span className={styles.legendItem}>
        <span className={styles.heatRamp} aria-hidden="true">
          <span className={`${styles.swatch} ${styles.heatOut_1}`} />
          <span className={`${styles.swatch} ${styles.heatOut_3}`} />
          <span className={`${styles.swatch} ${styles.heatOut_5}`} />
        </span>
        Outside Scale (Low → High)
      </span>
      <span className={styles.legendItem}>Hover any note for play count</span>
    </div>
  );
}
