import { useEffect, useState } from 'react';
import { NOTES } from '../utils/musicLogic';
import { guitarInput } from '../audio/guitarInput';
import { useIsGuitarConnected } from '../audio/hooks';
import styles from './TunerPanel.module.css';

const STANDARD_STRINGS = [
  { note: 'E', midi: 40, name: '6th' },
  { note: 'A', midi: 45, name: '5th' },
  { note: 'D', midi: 50, name: '4th' },
  { note: 'G', midi: 55, name: '3rd' },
  { note: 'B', midi: 59, name: '2nd' },
  { note: 'E', midi: 64, name: '1st' },
];

const IN_TUNE_CENTS = 5;
const HOLD_MS = 1200; // keep showing the last note briefly after it fades out

/** Smoothed tuner reading, driven by its own animation loop. */
function useTunerReading() {
  const [reading, setReading] = useState({ midiNote: null, frequency: 0, cents: 0, live: false });

  useEffect(() => {
    let rafId;
    let smoothed = 0;
    let held = null;
    let heldAt = 0;

    const loop = () => {
      rafId = requestAnimationFrame(loop);
      const pitch = guitarInput.getState().pitch;
      const now = performance.now();
      if (pitch) {
        held = pitch;
        heldAt = now;
      } else if (held && now - heldAt > HOLD_MS) {
        held = null;
      }

      // Low-pass filter the needle to avoid jitter.
      const target = pitch ? pitch.cents : held ? smoothed : 0;
      smoothed = smoothed * 0.8 + target * 0.2;

      setReading((prev) => {
        const next = {
          midiNote: held ? held.midiNote : null,
          frequency: held ? held.frequency : 0,
          cents: Math.round(smoothed * 10) / 10,
          live: !!pitch,
        };
        return prev.midiNote === next.midiNote && prev.cents === next.cents && prev.live === next.live ? prev : next;
      });
    };
    loop();
    return () => cancelAnimationFrame(rafId);
  }, []);

  return reading;
}

const TunerPanel = ({ onClose, onRequestConnect }) => {
  const isConnected = useIsGuitarConnected();
  const { midiNote, frequency, cents, live } = useTunerReading();
  const hasNote = midiNote !== null;

  const inTune = hasNote && Math.abs(cents) < IN_TUNE_CENTS;
  let tone = 'idle';
  let statusText = isConnected ? 'Play a string' : 'Connect your guitar to tune';
  if (hasNote) {
    tone = inTune ? 'good' : Math.abs(cents) < 15 ? 'close' : 'off';
    statusText = inTune ? 'In tune' : cents > 0 ? 'Sharp · tune down' : 'Flat · tune up';
  }

  let closestStringIdx = -1;
  if (hasNote) {
    let minDiff = Infinity;
    STANDARD_STRINGS.forEach((str, idx) => {
      const diff = Math.abs(midiNote - str.midi);
      if (diff < minDiff) {
        minDiff = diff;
        closestStringIdx = idx;
      }
    });
    if (minDiff > 3) closestStringIdx = -1;
  }

  // ±50 cents maps to ±45 degrees.
  const needleRotation = Math.max(-50, Math.min(50, cents)) * 0.9;

  return (
    <div className={`${styles.tunerPanel} glass-panel fade-in`} data-tone={tone} role="dialog" aria-label="Guitar tuner">
      <div className={styles.tunerHeader}>
        <h3>Tuner</h3>
        <button onClick={onClose} className="icon-button" aria-label="Close tuner" title="Close">
          <span className="material-symbols-outlined">close</span>
        </button>
      </div>

      <div className={styles.tunerContent}>
        <div className={`${styles.tunerNoteDisplay} ${live ? '' : styles.held}`}>
          <span className={styles.tunerNote}>{hasNote ? NOTES[midiNote % 12] : '–'}</span>
          {hasNote && <span className={styles.octave}>{Math.floor(midiNote / 12) - 1}</span>}
        </div>

        <div className={styles.tunerMeter} aria-hidden="true">
          <div className={styles.tunerScale} />
          <div className={styles.tunerNeedleContainer} style={{ transform: `translateX(-50%) rotate(${needleRotation}deg)` }}>
            <div className={styles.tunerNeedle} />
          </div>
          <div className={styles.tunerPivot} />
        </div>

        <div className={styles.readout} aria-live="polite">
          <span className={styles.tunerStatus}>{statusText}</span>
          {hasNote && (
            <span className={styles.details}>
              {cents > 0 ? '+' : ''}
              {Math.round(cents)}¢ · {frequency.toFixed(1)} Hz
            </span>
          )}
        </div>

        {!isConnected && (
          <button className={styles.connectBtn} onClick={onRequestConnect}>
            <span className="material-symbols-outlined">cable</span>
            Connect guitar
          </button>
        )}

        <div className={styles.stringsGuide}>
          {STANDARD_STRINGS.map((str, idx) => (
            <div key={idx} className={`${styles.stringGuideItem} ${closestStringIdx === idx ? styles.activeStringGuide : ''}`}>
              <span className={styles.stringGuideNote}>{str.note}</span>
              <span className={styles.stringGuideNum}>{str.name}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default TunerPanel;
