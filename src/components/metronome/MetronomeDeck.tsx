import { useCallback, useEffect, useRef, useState } from 'react';
import type { MetronomeSound, Subdivision } from '../../domain/types';
import { MetronomeEngine, type MetronomeTickInfo } from '../../audio/metronome';
import { Button } from '../ui/Primitives';
import styles from './MetronomeDeck.module.css';

const SUBDIVISIONS: readonly { value: Subdivision; label: string; short: string }[] = [
  { value: 1, label: 'Quarter (1/4)', short: '1/4' },
  { value: 2, label: 'Eighth (1/8)', short: '1/8' },
  { value: 3, label: 'Triplet (1/8T)', short: '1/8T' },
  { value: 4, label: 'Sixteenth (1/16)', short: '1/16' },
];

const SOUNDS: readonly { value: MetronomeSound; label: string }[] = [
  { value: 'woodblock', label: 'Wood' },
  { value: 'synth', label: 'Click' },
  { value: 'cowbell', label: 'Bell' },
];

export interface MetronomeDeckProps {
  bpm: number;
  subdivision: Subdivision;
  beatsPerBar?: number;
  soundType: MetronomeSound;
  onBpmChange: (bpm: number) => void;
  onSubdivisionChange: (sub: Subdivision) => void;
  onSoundChange: (sound: MetronomeSound) => void;
  onBeatsPerBarChange?: (beats: number) => void;
  onLogBpm?: (bpm: number, sub: Subdivision) => void;
  personalBestBpm?: number | null;
  graduationBpm?: number;
  enableSpaceShortcut?: boolean;
}

/** Precision studio metronome deck for both Workout Runner and standalone Tools view. */
export function MetronomeDeck({
  bpm,
  subdivision,
  beatsPerBar = 4,
  soundType,
  onBpmChange,
  onSubdivisionChange,
  onSoundChange,
  onBeatsPerBarChange,
  onLogBpm,
  personalBestBpm,
  graduationBpm,
  enableSpaceShortcut = true,
}: MetronomeDeckProps) {
  const engineRef = useRef<MetronomeEngine | null>(null);
  const tapTimesRef = useRef<number[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [activeBeat, setActiveBeat] = useState<number>(-1);
  const [pulseTone, setPulseTone] = useState<'accent' | 'beat' | 'sub' | 'idle'>('idle');
  const [beatsOverride, setBeatsOverride] = useState<number | null>(null);
  const [justLogged, setJustLogged] = useState(false);
  const beats = beatsOverride ?? beatsPerBar;

  useEffect(() => {
    const engine = new MetronomeEngine({ tempo: bpm, beatsPerBar: beats, subdivision, soundType });
    engine.onTick = (info: MetronomeTickInfo) => {
      setActiveBeat(info.beatIndex);
      setPulseTone(info.isAccent ? 'accent' : info.isBeat ? 'beat' : 'sub');
    };
    engineRef.current = engine;
    return () => {
      engine.stop();
      engineRef.current = null;
    };
    // Only create/destroy engine on mount/unmount; live parameters sync below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setTempo(bpm);
  }, [bpm]);

  useEffect(() => {
    engineRef.current?.setSubdivision(subdivision);
  }, [subdivision]);

  useEffect(() => {
    engineRef.current?.setSoundType(soundType);
  }, [soundType]);

  useEffect(() => {
    engineRef.current?.setBeatsPerBar(beats);
  }, [beats]);

  const togglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.isPlaying) {
      engine.stop();
      setIsPlaying(false);
      setActiveBeat(-1);
      setPulseTone('idle');
    } else {
      engine.start();
      setIsPlaying(true);
    }
  }, []);

  useEffect(() => {
    if (!enableSpaceShortcut) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      togglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enableSpaceShortcut, togglePlay]);

  const nudgeBpm = (delta: number) => {
    onBpmChange(Math.max(30, Math.min(300, bpm + delta)));
  };

  const handleTap = () => {
    const now = performance.now();
    const taps = tapTimesRef.current.filter((t) => now - t < 2400);
    taps.push(now);
    tapTimesRef.current = taps.slice(-5);
    if (taps.length >= 2) {
      let total = 0;
      for (let i = 1; i < taps.length; i++) {
        total += taps[i]! - taps[i - 1]!;
      }
      const avgMs = total / (taps.length - 1);
      if (avgMs > 180) {
        onBpmChange(Math.max(30, Math.min(300, Math.round(60000 / avgMs))));
      }
    }
  };

  const handleLogClick = () => {
    onLogBpm?.(bpm, subdivision);
    setJustLogged(true);
    window.setTimeout(() => setJustLogged(false), 1600);
  };

  const notesPerSec = ((bpm * subdivision) / 60).toFixed(1);

  return (
    <div className={styles.deck}>
      <div className={styles.headerRow}>
        <div className={styles.ledStrip} aria-hidden="true">
          {Array.from({ length: beats }, (_, idx) => {
            const isLit = isPlaying && activeBeat === idx;
            const toneClass = isLit ? (idx === 0 ? styles.ledAccent : styles.ledBeat) : '';
            return <span key={idx} className={`${styles.led} ${toneClass}`} />;
          })}
          {subdivision > 1 && (
            <span className={`${styles.subDot} ${isPlaying && pulseTone === 'sub' ? styles.ledSub : ''}`} />
          )}
        </div>

        <div className={styles.metaReadout}>
          <span className="mono-tabular">{notesPerSec} notes/sec</span>
          {personalBestBpm != null && <span className={styles.pbChip}>PB {personalBestBpm}</span>}
          {graduationBpm != null && <span className={styles.goalChip}>Goal {graduationBpm}</span>}
        </div>
      </div>

      <div className={styles.bpmRow}>
        <div className={styles.nudgeGroup}>
          <button type="button" className={styles.nudgeBtn} onClick={() => nudgeBpm(-5)} aria-label="Decrease tempo by 5 BPM">
            −5
          </button>
          <button type="button" className={styles.nudgeBtn} onClick={() => nudgeBpm(-1)} aria-label="Decrease tempo by 1 BPM">
            −1
          </button>
        </div>

        <div className={styles.bpmDisplay}>
          <span className={`${styles.bpmNumber} mono-tabular`}>{bpm}</span>
          <span className={styles.bpmUnit}>BPM</span>
        </div>

        <div className={styles.nudgeGroup}>
          <button type="button" className={styles.nudgeBtn} onClick={() => nudgeBpm(1)} aria-label="Increase tempo by 1 BPM">
            +1
          </button>
          <button type="button" className={styles.nudgeBtn} onClick={() => nudgeBpm(5)} aria-label="Increase tempo by 5 BPM">
            +5
          </button>
        </div>
      </div>

      <input
        type="range"
        min={30}
        max={300}
        value={bpm}
        onChange={(e) => onBpmChange(Number(e.target.value))}
        className={styles.slider}
        aria-label="Tempo slider in BPM"
      />

      <div className={styles.actionsRow}>
        <Button
          variant="primary"
          size="md"
          icon={isPlaying ? 'stop' : 'play_arrow'}
          className={styles.playBtn}
          onClick={togglePlay}
        >
          {isPlaying ? 'Stop Click' : 'Start Click'}
        </Button>

        <Button variant="secondary" size="md" icon="touch_app" onClick={handleTap}>
          Tap
        </Button>

        {onLogBpm && (
          <Button
            variant={justLogged ? 'primary' : 'secondary'}
            size="md"
            icon={justLogged ? 'check' : 'bookmark_add'}
            onClick={handleLogClick}
          >
            {justLogged ? 'Logged!' : `Log ${bpm}`}
          </Button>
        )}
      </div>

      <div className={styles.configRow}>
        <div className={styles.chipGroup} role="radiogroup" aria-label="Metronome subdivision">
          {SUBDIVISIONS.map((sub) => (
            <button
              key={sub.value}
              type="button"
              role="radio"
              aria-checked={subdivision === sub.value}
              className={`${styles.chip} ${subdivision === sub.value ? styles.chipActive : ''}`}
              onClick={() => onSubdivisionChange(sub.value)}
              title={sub.label}
            >
              {sub.short}
            </button>
          ))}
        </div>

        <div className={styles.rightConfig}>
          <label className={styles.meterSelect}>
            <span className="sr-only">Beats per bar</span>
            <select
              value={beats}
              onChange={(e) => {
                const next = Number(e.target.value);
                setBeatsOverride(next);
                onBeatsPerBarChange?.(next);
                engineRef.current?.setBeatsPerBar(next);
              }}
            >
              {[2, 3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>
                  {n}/4
                </option>
              ))}
            </select>
          </label>

          <div className={styles.chipGroup} role="radiogroup" aria-label="Click sound">
            {SOUNDS.map((snd) => (
              <button
                key={snd.value}
                type="button"
                role="radio"
                aria-checked={soundType === snd.value}
                className={`${styles.chip} ${soundType === snd.value ? styles.chipActive : ''}`}
                onClick={() => onSoundChange(snd.value)}
              >
                {snd.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
