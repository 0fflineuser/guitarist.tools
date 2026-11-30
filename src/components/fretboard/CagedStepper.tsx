import { useEffect, useMemo, useState } from 'react';
import type { CagedConfig, CagedShape, ScaleType } from '../../domain/types';
import { NOTES, SCALE_DEFINITIONS, SHAPES, formatScaleTitle } from '../../domain/music';
import {
  createCagedNoteGetter,
  findFretPositionForMidi,
  getShapeFocusFret,
  getShapePrimaryMidiNotes,
  matchPlayedMidiToShape,
} from '../../domain/caged';
import { useLivePitch } from '../../state/useLivePitch';
import { usePractice } from '../../state/store';
import { Badge, Button } from '../ui/Primitives';
import { Fretboard, FretboardLegend } from './Fretboard';
import styles from './CagedStepper.module.css';

export interface CagedStepperProps {
  config: CagedConfig;
  autoListen?: boolean;
  onAllShapesCompleted?: () => void;
}

/** Interactive C -> A -> G -> E -> D stepper with live synced fretboard and real-time note recognition. */
export function CagedStepper({ config, autoListen = false, onAllShapesCompleted }: CagedStepperProps) {
  const { data } = usePractice();
  const guitarTuning = data.guitarTuning;
  const shapes = config.shapes.length > 0 ? config.shapes : [...SHAPES];
  const [shapeIdx, setShapeIdx] = useState(0);
  const [completed, setCompleted] = useState<Set<CagedShape>>(() => new Set());
  const [keyIndex, setKeyIndex] = useState(config.keyIndex);
  const [scaleType, setScaleType] = useState<ScaleType>(config.scaleType);
  const [labelMode, setLabelMode] = useState<'notes' | 'intervals'>('notes');
  const [showPentatonic, setShowPentatonic] = useState(config.showPentatonic);
  const [showChord, setShowChord] = useState(config.showChord);
  const [showBluesNote, setShowBluesNote] = useState(config.showBluesNote);

  // Live guitar note recognition state
  const [listenEnabled, setListenEnabled] = useState(autoListen);
  const [autoAdvance, setAutoAdvance] = useState(false);
  const [playedMidi, setPlayedMidi] = useState<Set<number>>(() => new Set());
  const pitch = useLivePitch(listenEnabled);

  const activeShape = shapes[shapeIdx] ?? shapes[0] ?? 'G';
  const targetMidiSet = useMemo(
    () => getShapePrimaryMidiNotes(activeShape, keyIndex, scaleType, guitarTuning),
    [activeShape, keyIndex, scaleType, guitarTuning],
  );

  // Lock in a played note after 35ms of steady pitch (fixes React skipping duplicate-value effects)
  const [playedCanonical, setPlayedCanonical] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    if (!listenEnabled || pitch.midiNote === null) return;
    const midi = pitch.midiNote;
    const canonical = matchPlayedMidiToShape(midi, targetMidiSet);
    if (canonical === null) return;

    // Lock in a played note after 18ms (~2 consecutive 100Hz AM4 CoreAudio frames)
    const timerId = window.setTimeout(() => {
      setPlayedMidi((prev) => {
        if (prev.has(midi) && prev.has(canonical)) return prev;
        const next = new Set(prev);
        next.add(midi);
        next.add(canonical);
        return next;
      });
      setPlayedCanonical((prev) => {
        if (prev.has(canonical)) return prev;
        const next = new Set(prev);
        next.add(canonical);

        if (autoAdvance && next.size >= targetMidiSet.size) {
          window.setTimeout(() => {
            setCompleted((done) => new Set(done).add(activeShape));
            setPlayedMidi(new Set());
            setPlayedCanonical(new Set());
            setShapeIdx((idx) => (idx < shapes.length - 1 ? idx + 1 : idx));
          }, 420);
        }
        return next;
      });
    }, 18);

    return () => window.clearTimeout(timerId);
  }, [listenEnabled, pitch.midiNote, targetMidiSet, autoAdvance, activeShape, shapes.length]);

  const liveIsWrong =
    listenEnabled && pitch.midiNote !== null && matchPlayedMidiToShape(pitch.midiNote, targetMidiSet) === null;

  const livePosition = useMemo(
    () =>
      listenEnabled && pitch.midiNote !== null
        ? findFretPositionForMidi(pitch.midiNote, activeShape, keyIndex, scaleType, guitarTuning)
        : null,
    [listenEnabled, pitch.midiNote, activeShape, keyIndex, scaleType, guitarTuning],
  );

  const getNote = useMemo(
    () =>
      createCagedNoteGetter({
        keyIndex,
        scaleType,
        shape: activeShape,
        labelMode,
        showPentatonic,
        showChord,
        showBluesNote,
        tuning: guitarTuning,
        playedMidiNotes: listenEnabled ? playedMidi : undefined,
        wrongMidiNote: liveIsWrong ? pitch.midiNote : null,
      }),
    [
      keyIndex,
      scaleType,
      activeShape,
      labelMode,
      showPentatonic,
      showChord,
      showBluesNote,
      guitarTuning,
      listenEnabled,
      playedMidi,
      liveIsWrong,
      pitch.midiNote,
    ],
  );

  const focusFret = useMemo(
    () => getShapeFocusFret(activeShape, keyIndex, scaleType),
    [activeShape, keyIndex, scaleType],
  );

  const resetPlayed = () => {
    setPlayedMidi(new Set());
    setPlayedCanonical(new Set());
  };

  const switchShape = (idx: number) => {
    setShapeIdx(idx);
    resetPlayed();
  };

  const handleCompleteShape = () => {
    const nextDone = new Set(completed);
    nextDone.add(activeShape);
    setCompleted(nextDone);
    resetPlayed();

    if (shapeIdx < shapes.length - 1) {
      setShapeIdx(shapeIdx + 1);
    } else if (nextDone.size >= shapes.length) {
      onAllShapesCompleted?.();
    }
  };

  return (
    <div className={styles.wrapper}>
      <div className={styles.topRow}>
        <div>
          <div className={styles.kicker}>CAGED Shape Stepper · {completed.size}/{shapes.length} done</div>
          <h3 className={styles.scaleHeading}>
            {formatScaleTitle(keyIndex, scaleType)} — <span className={styles.shapeAccent}>{activeShape} Shape</span>
          </h3>
        </div>

        <div className={styles.shapePills} role="tablist" aria-label="CAGED shapes">
          {shapes.map((shape, idx) => {
            const isCurrent = idx === shapeIdx;
            const isDone = completed.has(shape);
            return (
              <button
                key={shape}
                type="button"
                role="tab"
                aria-selected={isCurrent}
                className={`${styles.shapeBtn} ${isCurrent ? styles.shapeCurrent : ''} ${isDone ? styles.shapeDone : ''}`}
                onClick={() => switchShape(idx)}
              >
                <span>{shape}</span>
                {isDone && (
                  <span className="material-symbols-outlined" aria-hidden="true">
                    check
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className={styles.listenBar}>
        <div className={styles.listenLeft}>
          <Button
            variant={listenEnabled ? 'primary' : 'secondary'}
            size="sm"
            icon={listenEnabled ? 'mic' : 'mic_off'}
            onClick={() => {
              setListenEnabled((v) => !v);
              resetPlayed();
            }}
          >
            {pitch.isConnecting ? 'Connecting…' : listenEnabled ? 'Listening (Live Notes)' : 'Recognize My Notes'}
          </Button>

          {listenEnabled && (
            <>
              {pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}
              <Badge tone={pitch.noteName ? (liveIsWrong ? 'danger' : 'success') : 'neutral'}>
                {pitch.noteName
                  ? `Playing ${pitch.noteName} (${pitch.frequency.toFixed(1)} Hz) · ${liveIsWrong ? 'Outside Shape' : 'In Shape ✓'}`
                  : 'Play a note on your guitar…'}
              </Badge>
              <Badge tone={playedCanonical.size >= targetMidiSet.size ? 'success' : 'accent'}>
                {playedCanonical.size}/{targetMidiSet.size} notes hit
              </Badge>
            </>
          )}
        </div>

        {listenEnabled && (
          <div className={styles.listenRight}>
            <button
              type="button"
              className={`${styles.toggleChip} ${autoAdvance ? styles.chipOn : ''}`}
              onClick={() => setAutoAdvance((v) => !v)}
            >
              Auto-Next Shape
            </button>
            <Button variant="ghost" size="sm" icon="replay" onClick={resetPlayed}>
              Clear
            </Button>
          </div>
        )}
      </div>

      {pitch.error && (
        <div className={styles.errorText} role="alert">
          {pitch.error}
        </div>
      )}

      <Fretboard
        getNote={getNote}
        tuning={guitarTuning}
        focusFret={focusFret}
        livePosition={livePosition}
        ariaLabel={`${formatScaleTitle(keyIndex, scaleType)} ${activeShape} shape fretboard`}
      />

      <div className={styles.controlsRow}>
        <div className={styles.inlineControls}>
          <label className={styles.selectWrap}>
            <span className={styles.controlLabel}>Key</span>
            <select
              value={keyIndex}
              onChange={(e) => {
                setKeyIndex(Number(e.target.value));
                resetPlayed();
              }}
            >
              {NOTES.map((n, i) => (
                <option key={n} value={i}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.selectWrap}>
            <span className={styles.controlLabel}>Scale</span>
            <select
              value={scaleType}
              onChange={(e) => {
                setScaleType(e.target.value as ScaleType);
                resetPlayed();
              }}
            >
              {(Object.keys(SCALE_DEFINITIONS) as ScaleType[]).map((key) => (
                <option key={key} value={key}>
                  {SCALE_DEFINITIONS[key].label}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className={`${styles.toggleChip} ${labelMode === 'intervals' ? styles.chipOn : ''}`}
            onClick={() => setLabelMode((m) => (m === 'notes' ? 'intervals' : 'notes'))}
          >
            {labelMode === 'notes' ? 'Notes' : 'Intervals'}
          </button>

          <button
            type="button"
            className={`${styles.toggleChip} ${showPentatonic ? styles.chipOn : ''}`}
            onClick={() => setShowPentatonic((v) => !v)}
          >
            Pentatonic
          </button>

          <button
            type="button"
            className={`${styles.toggleChip} ${showChord ? styles.chipOn : ''}`}
            onClick={() => setShowChord((v) => !v)}
          >
            Triads
          </button>

          <button
            type="button"
            className={`${styles.toggleChip} ${showBluesNote ? styles.chipOn : ''}`}
            onClick={() => setShowBluesNote((v) => !v)}
          >
            b5 Blue
          </button>
        </div>

        <Button variant="primary" size="md" icon="arrow_forward" onClick={handleCompleteShape}>
          {shapeIdx < shapes.length - 1
            ? `Finish ${activeShape} → Next (${shapes[shapeIdx + 1]})`
            : `Complete ${activeShape} Shape`}
        </Button>
      </div>

      <FretboardLegend showPentatonic={showPentatonic} showChord={showChord} showBluesNote={showBluesNote} />
    </div>
  );
}
