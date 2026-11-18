import { useEffect, useRef, useState } from 'react';
import { metronome } from '../utils/metronomeLogic';
import { usePersistentState } from '../utils/storage';
import Button from './shared/Button';
import Select from './shared/Select';
import styles from './MetronomeWidget.module.css';

const TAP_RESET_MS = 2000;
const clampTempo = (t) => Math.max(30, Math.min(300, Math.round(t)));

/**
 * Floating metronome. It stays mounted while closed so the click keeps going;
 * `onPlayingChange` lets the tools button show that it is running.
 */
const MetronomeWidget = ({ isOpen, onClose, onPlayingChange }) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [tempo, setTempo] = usePersistentState('gt_metronome_tempo', 120);
  const [beatsPerBar, setBeatsPerBar] = usePersistentState('gt_metronome_beats', 4);
  const [subdivision, setSubdivision] = usePersistentState('gt_metronome_subdivision', 1);
  const [soundType, setSoundType] = usePersistentState('gt_metronome_sound', 'synth');
  const [visualTick, setVisualTick] = useState(null);
  const [activeBeat, setActiveBeat] = useState(0);
  const tapTimes = useRef([]);

  // Keep the engine in sync with the (possibly persisted) settings.
  useEffect(() => {
    metronome.setTempo(tempo);
    metronome.setBeatsPerBar(beatsPerBar);
    metronome.setSubdivision(subdivision);
    metronome.setSoundType(soundType);
  }, [tempo, beatsPerBar, subdivision, soundType]);

  useEffect(() => {
    let clearTimer;
    metronome.onTick = (isAccent, isBeat, _isSub, beatIndex) => {
      setVisualTick(isAccent ? 'accent' : isBeat ? 'beat' : 'sub');
      if (isBeat) setActiveBeat(beatIndex);
      clearTimeout(clearTimer);
      clearTimer = setTimeout(() => setVisualTick(null), 100);
    };
    return () => {
      clearTimeout(clearTimer);
      metronome.onTick = null;
      metronome.stop();
    };
  }, []);

  useEffect(() => {
    onPlayingChange?.(isPlaying);
  }, [isPlaying, onPlayingChange]);

  const togglePlay = () => {
    if (isPlaying) {
      metronome.stop();
    } else {
      setActiveBeat(0);
      metronome.start();
    }
    setIsPlaying(!isPlaying);
  };

  const handleTap = () => {
    const now = performance.now();
    const times = tapTimes.current;
    if (times.length && now - times[times.length - 1] > TAP_RESET_MS) times.length = 0;
    times.push(now);
    if (times.length > 5) times.shift();
    if (times.length >= 2) {
      const avg = (times[times.length - 1] - times[0]) / (times.length - 1);
      setTempo(clampTempo(60000 / avg));
    }
  };

  // Keyboard shortcuts while the panel is open: space toggles, arrows nudge the tempo.
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.target.closest('input, select, textarea, button')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
        e.preventDefault();
        setTempo((t) => clampTempo(t + (e.shiftKey ? 5 : 1)));
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setTempo((t) => clampTempo(t - (e.shiftKey ? 5 : 1)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!isOpen) return null;

  return (
    <div className={`${styles.metronomePanel} glass-panel fade-in`} role="dialog" aria-label="Metronome">
      <button onClick={onClose} className={styles.closeBtn} aria-label="Close metronome" title="Close">
        <span className="material-symbols-outlined">close</span>
      </button>

      <div className={styles.beatIndicatorsRow} aria-hidden="true">
        {Array.from({ length: beatsPerBar }).map((_, i) => (
          <div
            key={i}
            className={[
              styles.beatIndicatorDot,
              i === 0 && styles.accentDot,
              isPlaying && activeBeat === i && styles.activeDot,
              isPlaying && activeBeat === i && visualTick === 'accent' && styles.activeAccentDot,
            ]
              .filter(Boolean)
              .join(' ')}
          />
        ))}
      </div>

      <div className={styles.displayContainer}>
        <button
          className={styles.adjustBtn}
          onClick={() => setTempo(clampTempo(tempo - 1))}
          disabled={tempo <= 30}
          aria-label="Decrease tempo"
        >
          <span className="material-symbols-outlined">remove</span>
        </button>

        <div className={styles.metronomeDisplay}>
          <span className={styles.bpmText}>{tempo}</span>
          <span className={styles.bpmLabel}>BPM</span>
        </div>

        <button
          className={styles.adjustBtn}
          onClick={() => setTempo(clampTempo(tempo + 1))}
          disabled={tempo >= 300}
          aria-label="Increase tempo"
        >
          <span className="material-symbols-outlined">add</span>
        </button>
      </div>

      <div className={styles.metronomeControlsInner}>
        <input
          type="range"
          min="30"
          max="300"
          value={tempo}
          onChange={(e) => setTempo(parseInt(e.target.value, 10))}
          className={styles.bpmSlider}
          aria-label="Tempo"
        />

        <Button variant="secondary" className={styles.tapBtn} onClick={handleTap}>
          Tap Tempo
        </Button>

        <div className={styles.settingsRow}>
          <Select label="Time" value={beatsPerBar} onChange={(e) => setBeatsPerBar(parseInt(e.target.value, 10))}>
            {[2, 3, 4, 5, 6, 7, 8].map((b) => (
              <option key={b} value={b}>
                {b}/4
              </option>
            ))}
          </Select>

          <Select label="Notes" value={subdivision} onChange={(e) => setSubdivision(parseInt(e.target.value, 10))}>
            <option value={1}>1/4</option>
            <option value={2}>1/8</option>
            <option value={3}>1/8 T</option>
            <option value={4}>1/16</option>
          </Select>

          <Select label="Sound" value={soundType} onChange={(e) => setSoundType(e.target.value)}>
            <option value="synth">Synth</option>
            <option value="woodblock">Woodblock</option>
            <option value="cowbell">Cowbell</option>
          </Select>
        </div>

        <Button variant={isPlaying ? 'secondary' : 'primary'} onClick={togglePlay} aria-label={isPlaying ? 'Stop' : 'Start'}>
          <span className={`material-symbols-outlined ${styles.playIcon}`}>{isPlaying ? 'pause' : 'play_arrow'}</span>
        </Button>
        <p className={styles.shortcutHint}>Space to start/stop · arrows to nudge tempo</p>
      </div>
    </div>
  );
};

export default MetronomeWidget;
