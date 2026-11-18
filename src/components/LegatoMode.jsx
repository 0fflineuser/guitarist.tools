import { useRef, useState } from 'react';
import { NOTES } from '../utils/musicLogic';
import { guitarInput } from '../audio/guitarInput';
import { useAudioFrames, useIsGuitarConnected, useLiveMidi, useNoteEvents } from '../audio/hooks';
import { playCompleteCue, playStepCue } from '../audio/cues';
import Button from './shared/Button';
import { ConnectNotice } from './trainer/TrainerParts';
import styles from './LegatoMode.module.css';

const EXERCISES = [
  {
    id: 'hammer-on',
    icon: 'keyboard_double_arrow_up',
    name: 'Hammer-On',
    description: 'Pick a note, then hammer onto a higher fret on the same string without picking again.',
    steps: [
      { type: 'pick', label: 'Pick', instruction: 'Pick any note' },
      { type: 'legato', label: 'Hammer-on', direction: 'up', instruction: 'Hammer to a higher note' },
    ],
  },
  {
    id: 'pull-off',
    icon: 'keyboard_double_arrow_down',
    name: 'Pull-Off',
    description: 'Pick a note, then pull your finger off to sound a lower fret or the open string.',
    steps: [
      { type: 'pick', label: 'Pick', instruction: 'Pick any note' },
      { type: 'legato', label: 'Pull-off', direction: 'down', instruction: 'Pull off to a lower note' },
    ],
  },
  {
    id: 'ascending-run',
    icon: 'trending_up',
    name: 'Ascending Run',
    description: 'One pick, two hammer-ons. The core of three-notes-per-string runs.',
    steps: [
      { type: 'pick', label: 'Pick', instruction: 'Pick the starting note' },
      { type: 'legato', label: 'Hammer 1', direction: 'up', instruction: 'Hammer to a higher note' },
      { type: 'legato', label: 'Hammer 2', direction: 'up', instruction: 'Hammer higher again' },
    ],
  },
  {
    id: 'descending-run',
    icon: 'trending_down',
    name: 'Descending Run',
    description: 'One pick, two pull-offs. Builds clean descending lines.',
    steps: [
      { type: 'pick', label: 'Pick', instruction: 'Pick the high starting note' },
      { type: 'legato', label: 'Pull 1', direction: 'down', instruction: 'Pull off to a lower note' },
      { type: 'legato', label: 'Pull 2', direction: 'down', instruction: 'Pull off lower again' },
    ],
  },
  {
    id: 'trill',
    icon: 'sync',
    name: 'Trill',
    description: 'Pick once, then alternate between two notes using only hammer-ons and pull-offs.',
    steps: [
      { type: 'pick', label: 'Pick', instruction: 'Pick the starting note' },
      { type: 'legato', label: 'Hammer', direction: 'up', instruction: 'Hammer up' },
      { type: 'legato', label: 'Pull', direction: 'down', instruction: 'Pull off down' },
      { type: 'legato', label: 'Hammer', direction: 'up', instruction: 'Hammer up' },
    ],
  },
  {
    id: 'pivot',
    icon: 'unfold_more',
    name: 'Pivot',
    description: 'Pick once, hammer up twice, then pull off twice back down. Great for finger independence.',
    steps: [
      { type: 'pick', label: 'Pick', instruction: 'Pick the starting note' },
      { type: 'legato', label: 'Hammer 1', direction: 'up', instruction: 'Hammer up' },
      { type: 'legato', label: 'Hammer 2', direction: 'up', instruction: 'Hammer further up' },
      { type: 'legato', label: 'Pull 1', direction: 'down', instruction: 'Pull off down' },
      { type: 'legato', label: 'Pull 2', direction: 'down', instruction: 'Pull off further down' },
    ],
  },
];

const INITIAL_FEEDBACK = { type: 'info', message: 'Pick the first note to begin.' };
const FEEDBACK_ICON = { success: 'check_circle', error: 'cancel', warning: 'error', info: 'info' };
const WEAK_SUSTAIN_RATIO = 0.25;

const freshSteps = (exercise) => new Array(exercise.steps.length).fill('idle');

const LegatoMode = () => {
  const isGuitarConnected = useIsGuitarConnected();
  const liveMidi = useLiveMidi();

  const [exerciseIndex, setExerciseIndex] = useState(0);
  const exercise = EXERCISES[exerciseIndex];
  const [currentStep, setCurrentStep] = useState(0);
  const [stepStates, setStepStates] = useState(() => freshSteps(exercise));
  const [feedback, setFeedback] = useState(INITIAL_FEEDBACK);
  const [successCount, setSuccessCount] = useState(0);
  const [attemptCount, setAttemptCount] = useState(0);

  const selectExercise = (idx) => {
    setExerciseIndex(idx);
    setCurrentStep(0);
    setStepStates(freshSteps(EXERCISES[idx]));
    setFeedback(INITIAL_FEEDBACK);
  };

  const fail = (message) => {
    const states = freshSteps(exercise);
    states[currentStep] = 'failed';
    setStepStates(states);
    setFeedback({ type: 'error', message });
    setAttemptCount((n) => n + 1);
    setCurrentStep(0);
  };

  const succeed = () => {
    const states = currentStep === 0 ? freshSteps(exercise) : [...stepStates];
    states[currentStep] = 'success';
    setStepStates(states);

    if (currentStep === exercise.steps.length - 1) {
      setFeedback({ type: 'success', message: 'Clean legato! Pick again to repeat the drill.' });
      setSuccessCount((n) => n + 1);
      setAttemptCount((n) => n + 1);
      setCurrentStep(0);
      playCompleteCue();
    } else {
      const next = exercise.steps[currentStep + 1];
      setFeedback({ type: 'success', message: `Good. Now: ${next.instruction.toLowerCase()}.` });
      setCurrentStep(currentStep + 1);
      playStepCue();
    }
  };

  useNoteEvents(({ midiNote, picked, previousMidiNote }) => {
    const step = exercise.steps[currentStep];
    if (step.type === 'pick') {
      if (picked) succeed();
      else setFeedback({ type: 'warning', message: 'Start the drill with a picked note.' });
      return;
    }

    if (picked) {
      fail('That note was picked. Sound it with your fretting hand only.');
      return;
    }
    if (previousMidiNote === null || previousMidiNote === midiNote) return;

    const correct = step.direction === 'up' ? midiNote > previousMidiNote : midiNote < previousMidiNote;
    if (correct) {
      succeed();
    } else {
      fail(step.direction === 'up' ? 'A hammer-on should go to a higher note.' : 'A pull-off should go to a lower note.');
    }
  }, isGuitarConnected);

  // Sustain meter: current level relative to the level of the picked note.
  const sustainFillRef = useRef(null);
  const sustainWarningRef = useRef(null);
  const peakRef = useRef(0);
  useAudioFrames((_, rms) => {
    const gate = guitarInput.getState().noiseGate;
    if (rms < gate) peakRef.current = 0;
    else peakRef.current = Math.max(peakRef.current * 0.999, rms);
    const ratio = peakRef.current > 0 ? rms / peakRef.current : 0;
    if (sustainFillRef.current) sustainFillRef.current.style.width = `${Math.round(ratio * 100)}%`;
    if (sustainWarningRef.current) {
      sustainWarningRef.current.dataset.show = rms > gate && ratio < WEAK_SUSTAIN_RATIO ? 'true' : 'false';
    }
  }, isGuitarConnected);

  return (
    <div className={styles.legatoLayout}>
      <section className={`glass-panel ${styles.infoPanel}`} aria-label="Exercises">
        <h3 className="eyebrow">Exercise</h3>
        <div className={styles.exerciseList}>
          {EXERCISES.map((ex, idx) => (
            <button
              key={ex.id}
              className={`${styles.exerciseCard} ${exerciseIndex === idx ? styles.activeCard : ''}`}
              onClick={() => selectExercise(idx)}
              aria-pressed={exerciseIndex === idx}
            >
              <div className={styles.exerciseCardHeader}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  {ex.icon}
                </span>
                <h4>{ex.name}</h4>
              </div>
              <p>{ex.description}</p>
            </button>
          ))}
        </div>
      </section>

      <section className={`glass-panel ${styles.dashboardPanel}`} aria-label="Workout">
        <div className={styles.headerRow}>
          <h3>{exercise.name}</h3>
          <div className={styles.statsContainer}>
            <div className={styles.statBox}>
              <span className="eyebrow">Clean</span>
              <span className={styles.statVal}>{successCount}</span>
            </div>
            <div className={styles.statBox}>
              <span className="eyebrow">Attempts</span>
              <span className={styles.statVal}>{attemptCount}</span>
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                setSuccessCount(0);
                setAttemptCount(0);
              }}
            >
              Reset
            </Button>
          </div>
        </div>

        <div className={styles.trainerConsole}>
          <div className={styles.noteDisplay}>
            <span className={styles.pitchName}>{liveMidi !== null ? NOTES[liveMidi % 12] : '–'}</span>
            <span className={styles.pitchDetails}>
              {liveMidi !== null ? `Octave ${Math.floor(liveMidi / 12) - 1}` : 'No note detected'}
            </span>
          </div>

          <ol className={styles.sequenceFlow}>
            {exercise.steps.map((step, idx) => {
              let stepClass = styles.stepBubble;
              if (stepStates[idx] === 'success') stepClass += ` ${styles.stepSuccess}`;
              else if (stepStates[idx] === 'failed') stepClass += ` ${styles.stepFailed}`;
              else if (currentStep === idx) stepClass += ` ${styles.stepActive}`;
              return (
                <li key={idx} className={stepClass} aria-current={currentStep === idx ? 'step' : undefined}>
                  <span className={styles.stepLabel}>
                    {idx + 1}. {step.label}
                  </span>
                  <span className={styles.stepDesc}>{step.instruction}</span>
                </li>
              );
            })}
          </ol>

          {isGuitarConnected ? (
            <>
              <div className={`${styles.feedbackConsole} ${styles[feedback.type]}`} aria-live="polite">
                <span className="material-symbols-outlined" aria-hidden="true">
                  {FEEDBACK_ICON[feedback.type]}
                </span>
                <p>{feedback.message}</p>
              </div>

              <div className={styles.sustainContainer}>
                <div className={styles.sustainHeader}>
                  <span>Sustain (relative to the picked note)</span>
                </div>
                <div className={styles.sustainBarBg}>
                  <div ref={sustainFillRef} className={styles.sustainBarFill} />
                  <div className={styles.sustainThresholdLine} style={{ left: `${WEAK_SUSTAIN_RATIO * 100}%` }} />
                </div>
                <p ref={sustainWarningRef} className={styles.sustainWarning} data-show="false">
                  Sustain is dropping. Hammer and pull with more force so the notes keep ringing.
                </p>
              </div>
            </>
          ) : (
            <ConnectNotice>Connect your guitar from the tools button to have your legato checked.</ConnectNotice>
          )}
        </div>
      </section>
    </div>
  );
};

export default LegatoMode;
