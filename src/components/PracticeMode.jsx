import { useEffect, useMemo, useRef, useState } from 'react';
import Fretboard from './Fretboard';
import FretboardLegend from './FretboardLegend';
import { NOTES, SHAPES, getShapeMidiNotes } from '../utils/musicLogic';
import { cagedNoteGetter, getPracticeSequences, getSequenceProgress } from '../utils/caged';
import { usePersistentState } from '../utils/storage';
import { useIsGuitarConnected, useNoteEvents } from '../audio/hooks';
import { playSuccessChime } from '../audio/cues';
import Toggle from './shared/Toggle';
import Button from './shared/Button';
import ChipGroup from './shared/ChipGroup';
import styles from './PracticeMode.module.css';

const ALL_KEYS = NOTES.map((_, i) => i);
const KEY_OPTIONS = NOTES.map((n, i) => ({ value: i, label: n }));
const SCALE_OPTIONS = [
  { value: 'major', label: 'Major' },
  { value: 'minor', label: 'Minor' },
];
const SHAPE_OPTIONS = SHAPES.map((s) => ({ value: s, label: s }));
const NEXT_CHALLENGE_DELAY_MS = 1500;

const midiName = (midi) => `${NOTES[midi % 12]}${Math.floor(midi / 12) - 1}`;
const pick = (list) => list[Math.floor(Math.random() * list.length)];

function celebrate() {
  playSuccessChime();
  // Loaded on demand: only needed after a success.
  import('canvas-confetti').then(({ default: confetti }) => {
    confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 }, disableForReducedMotion: true });
  });
}

const PracticeMode = () => {
  const isGuitarConnected = useIsGuitarConnected();
  const [allowedKeys, setAllowedKeys] = usePersistentState('gt_practice_keys', ALL_KEYS);
  const [allowedScales, setAllowedScales] = usePersistentState('gt_practice_scales', ['major', 'minor']);
  const [allowedShapes, setAllowedShapes] = usePersistentState('gt_practice_shapes', SHAPES);
  const [labelMode] = usePersistentState('gt_label_mode', 'notes');

  const [challenge, setChallenge] = useState(null);
  const [showAnswer, setShowAnswer] = useState(false);
  const [showPentatonic, setShowPentatonic] = useState(true);
  const [showChord, setShowChord] = useState(false);
  const [playedNotes, setPlayedNotes] = useState([]);
  const [solvedCount, setSolvedCount] = useState(0);

  const solvedRef = useRef(false);
  const nextTimerRef = useRef(null);

  const canPick = allowedKeys.length > 0 && allowedScales.length > 0 && allowedShapes.length > 0;

  const pickRandom = () => {
    if (!canPick) return;
    clearTimeout(nextTimerRef.current);
    let next;
    for (let attempt = 0; attempt < 10; attempt++) {
      next = { keyIndex: pick(allowedKeys), isMinor: pick(allowedScales) === 'minor', shape: pick(allowedShapes) };
      const same =
        challenge &&
        challenge.keyIndex === next.keyIndex &&
        challenge.isMinor === next.isMinor &&
        challenge.shape === next.shape;
      if (!same) break;
    }
    solvedRef.current = false;
    setChallenge(next);
    setPlayedNotes([]);
    setShowAnswer(false);
  };

  const pickRandomRef = useRef(pickRandom);
  useEffect(() => {
    pickRandomRef.current = pickRandom;
  });
  useEffect(() => () => clearTimeout(nextTimerRef.current), []);

  const sequences = useMemo(
    () => (challenge ? getPracticeSequences(challenge.shape, challenge.keyIndex, challenge.isMinor) : []),
    [challenge]
  );
  const targetMidiNotes = useMemo(
    () =>
      new Set(challenge ? getShapeMidiNotes(challenge.shape, challenge.keyIndex, challenge.isMinor).flatMap((s) => [...s]) : []),
    [challenge]
  );
  const progress = sequences.map((seq) => getSequenceProgress(seq, playedNotes));
  const isSolved = sequences.some((seq, i) => progress[i] === seq.length);

  useNoteEvents(
    ({ midiNote }) => {
      if (solvedRef.current || targetMidiNotes.size === 0) return;
      // Ignore sympathetic resonance and harmonics far outside the shape.
      let min = Infinity;
      let max = -Infinity;
      targetMidiNotes.forEach((n) => {
        min = Math.min(min, n);
        max = Math.max(max, n);
      });
      if (midiNote < min - 4 || midiNote > max + 4) return;
      setPlayedNotes((prev) => (prev[prev.length - 1] === midiNote ? prev : [...prev, midiNote]));
    },
    isGuitarConnected && !!challenge
  );

  useEffect(() => {
    if (!isSolved || solvedRef.current) return;
    solvedRef.current = true;
    celebrate();
    nextTimerRef.current = setTimeout(() => {
      setSolvedCount((c) => c + 1);
      pickRandomRef.current();
    }, NEXT_CHALLENGE_DELAY_MS);
  }, [isSolved]);

  const challengeName = challenge && `${NOTES[challenge.keyIndex]} ${challenge.isMinor ? 'Minor' : 'Major'}`;

  return (
    <div className={styles.practiceMode}>
      <section className={`glass-panel ${styles.configPanel}`} aria-label="Challenge settings">
        <div className={styles.configGrid}>
          <ChipGroup label="Scales" multiple options={SCALE_OPTIONS} value={allowedScales} onChange={setAllowedScales} />
          <ChipGroup label="Shapes" multiple options={SHAPE_OPTIONS} value={allowedShapes} onChange={setAllowedShapes} />
          <ChipGroup
            label="Keys"
            multiple
            options={KEY_OPTIONS}
            value={allowedKeys}
            onChange={setAllowedKeys}
            actions={
              <div className={styles.linkActions}>
                <button type="button" onClick={() => setAllowedKeys(ALL_KEYS)}>
                  All
                </button>
                <button type="button" onClick={() => setAllowedKeys([])}>
                  None
                </button>
              </div>
            }
          />
        </div>

        <div className={styles.practiceActions}>
          <Button onClick={pickRandom} disabled={!canPick}>
            {challenge ? 'Next Challenge' : 'Start Challenge'}
          </Button>
          {challenge && (
            <Button variant="secondary" onClick={() => setShowAnswer((v) => !v)}>
              {showAnswer ? 'Hide Answer' : 'Show Answer'}
            </Button>
          )}
        </div>
        {!canPick && <p className={styles.hint}>Select at least one scale, shape and key.</p>}
      </section>

      {challenge ? (
        <section className={`${styles.challengeDisplay} glass-panel fade-in`} aria-live="polite">
          <div className={styles.challengeMeta}>
            <span>Challenge</span>
            {solvedCount > 0 && <span>Solved this session: {solvedCount}</span>}
          </div>
          <h3 className={styles.challengeText}>
            Play the <span className={styles.highlightText}>{challengeName}</span> scale in the{' '}
            <span className={styles.highlightText}>{challenge.shape} shape</span>
          </h3>

          {isGuitarConnected ? (
            <div className={styles.progressContainer}>
              <p className={styles.instructions}>
                Play from the lowest root up to the highest root and back down. Any octave of the shape counts.
              </p>
              {sequences.map((seq, seqIdx) => (
                <div key={seqIdx} className={styles.progressSequence}>
                  {sequences.length > 1 && (
                    <div className={styles.sequenceLabel}>
                      {midiName(seq[0])} to {midiName(seq[Math.floor(seq.length / 2)])}
                    </div>
                  )}
                  <div className={styles.sequenceNotes}>
                    {seq.map((midiNote, noteIdx) => (
                      <span
                        key={noteIdx}
                        className={`${styles.progressNote} ${noteIdx < progress[seqIdx] ? styles.played : ''} ${
                          noteIdx === progress[seqIdx] ? styles.current : ''
                        }`}
                      >
                        {NOTES[midiNote % 12]}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
              {isSolved && <p className={styles.solved}>Nailed it! Next challenge coming up…</p>}
            </div>
          ) : (
            <p className={styles.hint}>
              Connect your guitar from the <strong>tools</strong> button to have your playing checked, or just play it
              and reveal the answer.
            </p>
          )}
        </section>
      ) : (
        <div className={`${styles.emptyState} glass-panel`}>
          <span className="material-symbols-outlined" aria-hidden="true">
            casino
          </span>
          <p>Pick your scales, shapes and keys, then start a random challenge.</p>
        </div>
      )}

      {challenge && showAnswer && (
        <section className={`${styles.fretboardWrapper} glass-panel reveal-animation`} aria-label="Answer">
          <div className={styles.answerHeader}>
            <FretboardLegend showPentatonic={showPentatonic} showChord={showChord} showResults={isGuitarConnected} />
            <div className={styles.answerToggles}>
              <Toggle id="practice-pentatonic-toggle" checked={showPentatonic} onChange={setShowPentatonic} label="Pentatonic" />
              <Toggle id="practice-chord-toggle" checked={showChord} onChange={setShowChord} label="Chord" />
            </div>
          </div>
          <Fretboard
            ariaLabel={`${challengeName} scale in the ${challenge.shape} shape`}
            getNote={cagedNoteGetter({
              ...challenge,
              labelMode,
              showPentatonic,
              showChord,
              playedNotes: isGuitarConnected ? playedNotes : null,
              targetMidiNotes,
            })}
          />
        </section>
      )}
    </div>
  );
};

export default PracticeMode;
