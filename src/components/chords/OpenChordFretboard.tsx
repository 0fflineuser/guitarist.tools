import { memo, useMemo } from 'react';
import { NOTES } from '../../domain/music';
import {
  getChordStringTargets,
  OPEN_CHORDS,
  type OpenChordId,
} from '../../domain/openChords';
import { getTuningStringLabels, type GuitarTuningConfig } from '../../domain/tuning';
import styles from './OpenChordProgressionsDrill.module.css';

export interface PlayedWrongNote {
  readonly stringIndex: number;
  readonly fret: number;
  readonly noteName: string;
}

export interface OpenChordFretboardProps {
  readonly chordId: OpenChordId;
  readonly tuning: GuitarTuningConfig;
  readonly status: 'idle' | 'correct' | 'wrong';
  readonly matchedStrings: ReadonlySet<number>;
  readonly wrongNotes: readonly PlayedWrongNote[];
}

const FRET_NUMBERS = [1, 2, 3, 4] as const;

/**
 * Minimalistic horizontal open-position guitar fretboard (nut + frets 1–4).
 * Highlights target chord notes in green when played cleanly and red when off-chord.
 */
export const OpenChordFretboard = memo(function OpenChordFretboard({
  chordId,
  tuning,
  status,
  matchedStrings,
  wrongNotes,
}: OpenChordFretboardProps) {
  const chord = OPEN_CHORDS[chordId];
  const stringLabels = useMemo(() => getTuningStringLabels(tuning).slice(0, 6), [tuning]);
  const targetsByString = useMemo(() => {
    const map = new Map<number, { fret: number; finger: number | null; noteName: string; isRoot: boolean }>();
    for (const t of getChordStringTargets(chordId, tuning)) {
      map.set(t.stringIndex, {
        fret: t.fret,
        finger: t.finger,
        noteName: t.noteName,
        isRoot: t.pitchClass === chord.rootPc,
      });
    }
    return map;
  }, [chord.rootPc, chordId, tuning]);

  const wrongByCell = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of wrongNotes) {
      map.set(`${w.stringIndex}:${w.fret}`, w.noteName);
    }
    return map;
  }, [wrongNotes]);

  return (
    <div
      className={[
        styles.fretboardShell,
        status === 'correct' ? styles.fretboardCorrect : '',
        status === 'wrong' ? styles.fretboardWrong : '',
      ]
        .filter(Boolean)
        .join(' ')}
      role="img"
      aria-label={`${chord.name} open chord fretboard diagram`}
    >
      <div className={styles.fretboardGrid}>
        {/* Header row: nut + fret numbers 1..4 */}
        <div className={styles.fretHeaderRow} aria-hidden="true">
          <span className={styles.stringLabelHead} />
          <span className={styles.nutHead}>Open</span>
          {FRET_NUMBERS.map((f) => (
            <span key={f} className={`${styles.fretNumHead} mono-tabular`}>
              {f}
            </span>
          ))}
        </div>

        {/* 6 guitar strings (high e = 0 -> low E = 5) */}
        {stringLabels.map((label, sIdx) => {
          const target = targetsByString.get(sIdx);
          const isMuted = !target;
          const isOpenTarget = target?.fret === 0;
          const isStringMatched = status === 'correct' || matchedStrings.has(sIdx);
          const isStringWrong = status === 'wrong' && !isStringMatched && !isMuted;
          const openWrongNote = wrongByCell.get(`${sIdx}:0`);

          return (
            <div key={`${sIdx}-${label}`} className={styles.stringRow}>
              <span className={`${styles.stringName} mono-tabular`}>{label}</span>

              {/* Nut / Open-string cell (fret 0) */}
              <div className={styles.nutCell}>
                {openWrongNote ? (
                  <span className={`${styles.noteDot} ${styles.noteDotWrong}`}>
                    {openWrongNote}
                  </span>
                ) : isMuted ? (
                  <span className={styles.mutedMark} title="Muted string">
                    ×
                  </span>
                ) : isOpenTarget ? (
                  <span
                    className={[
                      styles.noteDot,
                      styles.noteDotOpen,
                      target.isRoot ? styles.noteDotRoot : '',
                      isStringMatched ? styles.noteDotCorrect : '',
                      isStringWrong ? styles.noteDotWrong : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    title={`Open ${target.noteName}`}
                  >
                    {target.noteName}
                  </span>
                ) : (
                  <span className={styles.nutSpacer} aria-hidden="true" />
                )}
              </div>

              {/* Frets 1..4 */}
              {FRET_NUMBERS.map((fret) => {
                const isTargetHere = target?.fret === fret;
                const wrongLabel = wrongByCell.get(`${sIdx}:${fret}`);
                const showInlay = fret === 3 && sIdx === 2;

                return (
                  <div
                    key={fret}
                    className={`${styles.fretCell} ${fret === 1 ? styles.fretCellFirst : ''}`}
                    style={{ '--string-thickness': `${1 + sIdx * 0.28}px` } as React.CSSProperties}
                  >
                    <span className={styles.stringWire} aria-hidden="true" />
                    {showInlay && <span className={styles.fretInlay} aria-hidden="true" />}

                    {wrongLabel && !isTargetHere ? (
                      <span className={`${styles.noteDot} ${styles.noteDotWrong}`}>
                        {wrongLabel}
                      </span>
                    ) : isTargetHere ? (
                      <span
                        className={[
                          styles.noteDot,
                          target.isRoot ? styles.noteDotRoot : '',
                          isStringMatched ? styles.noteDotCorrect : '',
                          isStringWrong ? styles.noteDotWrong : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        title={`Fret ${fret} · ${target.noteName}${target.finger ? ` (finger ${target.finger})` : ''}`}
                      >
                        {target.noteName}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Subtle chord tone footer */}
      <div className={styles.chordToneFooter}>
        <span className="mono-tabular">
          Notes: {chord.pitchClasses.map((pc) => NOTES[pc]).join(' · ')}
        </span>
      </div>
    </div>
  );
});
