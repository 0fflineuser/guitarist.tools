import { useState } from 'react';
import Button from '../shared/Button';
import styles from './TrainerParts.module.css';

const GRADE_CLASS = { PERFECT: styles.perfect, GOOD: styles.good, MISS: styles.miss };

/** Streak / feedback / best streak row shared by the timing trainers. */
export const TrainerStats = ({ streak, maxStreak, accuracy, feedback }) => (
  <div className={styles.stats}>
    <div className={styles.statBox}>
      <span className="eyebrow">Streak</span>
      <span className={styles.statValue}>{streak}</span>
    </div>
    <div className={styles.feedback} aria-live="polite">
      {feedback.text && (
        <span key={feedback.key} className={`${styles.feedbackText} ${GRADE_CLASS[feedback.text] || ''}`}>
          {feedback.text}
        </span>
      )}
    </div>
    <div className={styles.statBox}>
      <span className="eyebrow">Best</span>
      <span className={styles.statValue}>{maxStreak}</span>
    </div>
    {accuracy !== undefined && (
      <div className={styles.statBox}>
        <span className="eyebrow">Accuracy</span>
        <span className={styles.statValue}>{accuracy === null ? '–' : `${accuracy}%`}</span>
      </div>
    )}
  </div>
);

/** Latency compensation slider with one-click calibration. */
export const LatencyControl = ({ latency, setLatency, calibrate, calibrationReady }) => {
  const [message, setMessage] = useState('');

  const handleCalibrate = () => {
    const value = calibrate();
    setMessage(value === null ? 'Play a few more on-beat strokes first.' : `Latency set to ${value} ms.`);
  };

  return (
    <div className={styles.latency}>
      <div className={styles.latencyText}>
        <span className={styles.latencyTitle}>Latency compensation</span>
        <span className={styles.help}>
          Accounts for audio interface and speaker delay. To calibrate, play steady on-beat strokes and press
          Auto-calibrate.
        </span>
      </div>
      <div className={styles.latencyControls}>
        <input
          type="range"
          min="0"
          max="300"
          step="5"
          value={latency}
          onChange={(e) => setLatency(parseInt(e.target.value, 10))}
          aria-label="Latency compensation in milliseconds"
        />
        <span className={styles.latencyValue}>{latency} ms</span>
        <Button variant="secondary" onClick={handleCalibrate} disabled={!calibrationReady} title="Uses your last 8 hits">
          Auto-calibrate
        </Button>
      </div>
      {message && <span className={styles.help}>{message}</span>}
    </div>
  );
};

/** Notice shown in place of live feedback when no guitar is connected. */
export const ConnectNotice = ({ children = 'Connect your guitar from the tools button to get live timing feedback.' }) => (
  <div className={styles.connectNotice}>
    <span className="material-symbols-outlined" aria-hidden="true">
      cable
    </span>
    <span>{children}</span>
  </div>
);
