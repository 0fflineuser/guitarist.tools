import { useEffect, useRef, useState } from 'react';
import { useIsGuitarConnected } from '../audio/hooks';
import { useTimingTrainer } from '../audio/useTimingTrainer';
import { usePersistentState } from '../utils/storage';
import ChipGroup from './shared/ChipGroup';
import Button from './shared/Button';
import { ConnectNotice, LatencyControl, TrainerStats } from './trainer/TrainerParts';
import styles from './RhythmMode.module.css';

// Targets per beat on a 16th-note grid (0 = beat, 2 = "&", 3 = "a").
const PATTERNS = {
  downpicking: { label: 'Downpicking (8ths)', steps: [0, 2], click: 2 },
  gallop: { label: 'Gallop (8th + two 16ths)', steps: [0, 2, 3], click: 4 },
  sixteenths: { label: 'Sixteenths', steps: [0, 1, 2, 3], click: 4 },
};
const PATTERN_OPTIONS = Object.entries(PATTERNS).map(([value, p]) => ({ value, label: p.label }));
const STEP_LABELS = ['1', 'e', '&', 'a'];
const TICKS_PER_STEP = 3; // 12 metronome ticks per beat / 4 sixteenths

const RhythmMode = () => {
  const isGuitarConnected = useIsGuitarConnected();
  const [mode, setMode] = usePersistentState('gt_rhythm_mode', 'downpicking');
  const [tempo, setTempo] = usePersistentState('gt_rhythm_tempo', 120);
  const [activeStep, setActiveStep] = useState(-1);
  const gridRef = useRef(null);
  const activeMode = PATTERNS[mode] ? mode : 'downpicking';
  const pattern = PATTERNS[activeMode];
  // Read by the audio scheduler, which runs outside React.
  const modeRef = useRef(activeMode);
  useEffect(() => {
    modeRef.current = activeMode;
  }, [activeMode]);

  const flashStep = (step, grade) => {
    const el = gridRef.current?.children[step];
    if (!el) return;
    el.classList.remove(styles.stepHitPerfect, styles.stepHitGood);
    void el.offsetWidth; // restart the animation
    el.classList.add(grade === 'PERFECT' ? styles.stepHitPerfect : styles.stepHitGood);
  };

  const trainer = useTimingTrainer({
    metronomeOptions: { tempo, subdivision: pattern.click },
    onStep: (tick, time, api) => {
      if (tick % TICKS_PER_STEP !== 0) return;
      const step = tick / TICKS_PER_STEP; // 0–15
      api.atTime(time, () => setActiveStep(step));
      if (PATTERNS[modeRef.current].steps.includes(step % 4)) api.addTarget({ time, step });
    },
    onGrade: (grade, target) => {
      if (target && (grade === 'PERFECT' || grade === 'GOOD')) flashStep(target.step, grade);
    },
  });

  const handleModeChange = (next) => {
    setMode(next);
    modeRef.current = next;
    trainer.metronome.setSubdivision(PATTERNS[next].click);
    trainer.resetTargets();
  };

  const handleTempoChange = (value) => {
    setTempo(value);
    trainer.metronome.setTempo(value);
  };

  const togglePlay = () => {
    if (trainer.isPlaying) {
      trainer.stop();
      setActiveStep(-1);
    } else {
      trainer.metronome.setTempo(tempo);
      trainer.metronome.setSubdivision(pattern.click);
      trainer.start();
    }
  };

  return (
    <div className={styles.rhythmMode}>
      <section className={`glass-panel ${styles.panel}`}>
        <ChipGroup label="Pattern" options={PATTERN_OPTIONS} value={activeMode} onChange={handleModeChange} />

        <div className={styles.sequencer} aria-hidden="true">
          <div className={styles.beatLabels}>
            {Array.from({ length: 16 }).map((_, i) => (
              <span key={i} className={i % 4 === 0 ? styles.beatLabel : ''}>
                {i % 4 === 0 ? i / 4 + 1 : STEP_LABELS[i % 4]}
              </span>
            ))}
          </div>
          <div className={styles.sequencerGrid} ref={gridRef}>
            {Array.from({ length: 16 }).map((_, i) => (
              <div
                key={i}
                className={[
                  styles.step,
                  pattern.steps.includes(i % 4) && styles.targetStep,
                  i % 4 === 0 && styles.beatStep,
                  activeStep === i && styles.activeStep,
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
            ))}
          </div>
        </div>

        {isGuitarConnected ? (
          <TrainerStats
            streak={trainer.streak}
            maxStreak={trainer.maxStreak}
            accuracy={trainer.accuracy}
            feedback={trainer.feedback}
          />
        ) : (
          <ConnectNotice />
        )}

        <div className={styles.controls}>
          <label className={styles.tempo}>
            <span className={styles.tempoHeader}>
              <span className="eyebrow">Tempo</span>
              <span className={styles.tempoValue}>{tempo} BPM</span>
            </span>
            <input
              type="range"
              min="30"
              max="300"
              value={tempo}
              onChange={(e) => handleTempoChange(parseInt(e.target.value, 10))}
            />
          </label>
          <Button onClick={togglePlay} variant={trainer.isPlaying ? 'secondary' : 'primary'} className={styles.playBtn}>
            {trainer.isPlaying ? 'Stop' : 'Start Practice'}
          </Button>
        </div>
      </section>

      <section className={`glass-panel ${styles.panel}`}>
        <LatencyControl
          latency={trainer.latency}
          setLatency={trainer.setLatency}
          calibrate={trainer.calibrate}
          calibrationReady={trainer.calibrationReady}
        />
      </section>
    </div>
  );
};

export default RhythmMode;
