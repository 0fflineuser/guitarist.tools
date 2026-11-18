import { useEffect, useRef, useState } from 'react';
import { NOTES, STRING_ROOTS, getTabPosition, getIntervalName } from '../utils/musicLogic';
import { getSharedAudioContext } from '../utils/audioContext';
import { usePersistentState } from '../utils/storage';
import { useIsGuitarConnected, useLiveMidi } from '../audio/hooks';
import { useTimingTrainer } from '../audio/useTimingTrainer';
import Fretboard from './Fretboard';
import Button from './shared/Button';
import ChipGroup from './shared/ChipGroup';
import Toggle from './shared/Toggle';
import { ConnectNotice, LatencyControl, TrainerStats } from './trainer/TrainerParts';
import styles from './BluesCoach.module.css';

const KEYS = ['A', 'C', 'D', 'E', 'G'];
const PROGRESSION = ['I', 'I', 'I', 'I', 'IV', 'IV', 'I', 'I', 'V', 'IV', 'I', 'V'];
const DEGREE_OFFSETS = { I: 0, IV: 5, V: 7 };
const BLUES_SCALE = [0, 3, 5, 6, 7, 10]; // 1 b3 4 b5 5 b7
const DOMINANT_7 = [0, 4, 7, 10];
const FRETBOARD_FRETS = 15;

// Voicings for the backing chords (MIDI notes), by chord root.
const VOICINGS = {
  0: [36, 55, 58, 64], // C7
  2: [38, 57, 60, 66], // D7
  4: [40, 56, 59, 62], // E7
  5: [41, 57, 60, 63], // F7
  7: [43, 50, 53, 59], // G7
  9: [45, 52, 55, 61], // A7
  11: [47, 51, 54, 57], // B7
};

function chordFor(key, degree) {
  const root = (NOTES.indexOf(key) + DEGREE_OFFSETS[degree]) % 12;
  return {
    root,
    name: `${NOTES[root]}7`,
    tones: DOMINANT_7.map((i) => (root + i) % 12),
    voicing: VOICINGS[root],
  };
}

// 12 triplet subdivisions per bar: 'D' = downstroke, 'U' = upstroke, '' = rest.
const PATTERNS = {
  shuffle: {
    name: 'Shuffle',
    description: 'Swung triplet feel: strum on the beat and on the last triplet of each beat.',
    steps: ['D', '', 'U', 'D', '', 'U', 'D', '', 'U', 'D', '', 'U'],
  },
  quarters: {
    name: 'Quarter notes',
    description: 'Four downstrokes per bar. Focus on pure timing.',
    steps: ['D', '', '', 'D', '', '', 'D', '', '', 'D', '', ''],
  },
  slow: {
    name: 'Slow blues',
    description: '12/8 feel: strum every triplet subdivision.',
    steps: ['D', 'D', 'U', 'D', 'D', 'U', 'D', 'D', 'U', 'D', 'D', 'U'],
  },
};
const PATTERN_OPTIONS = Object.entries(PATTERNS).map(([value, p]) => ({ value, label: p.name }));
const KEY_OPTIONS = KEYS.map((k) => ({ value: k, label: k }));
const SUB_LABELS = ['trip', 'let'];
const STROKE_ARROW = { D: '↓', U: '↑' };
const TICKS_PER_SUB = 4; // 12 ticks per beat / 3 triplets

function playChordHit(voicing, time, isDownstroke, duration) {
  const ctx = getSharedAudioContext();
  voicing.forEach((midi, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    osc.type = 'triangle';
    osc.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
    // Simulated strum: downstrokes low to high, upstrokes high to low.
    const hitTime = time + (isDownstroke ? idx * 0.015 : (voicing.length - 1 - idx) * 0.012);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, hitTime);
    filter.frequency.exponentialRampToValueAtTime(320, hitTime + duration);
    gain.gain.setValueAtTime(0, hitTime);
    gain.gain.linearRampToValueAtTime(isDownstroke ? 0.06 : 0.035, hitTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, hitTime + duration);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(hitTime);
    osc.stop(hitTime + duration + 0.1);
  });
}

const BluesCoach = () => {
  const isGuitarConnected = useIsGuitarConnected();
  const liveMidi = useLiveMidi();

  const [selectedKey, setSelectedKey] = usePersistentState('gt_blues_key', 'A');
  const [patternId, setPatternId] = usePersistentState('gt_blues_pattern', 'shuffle');
  const [tempo, setTempo] = usePersistentState('gt_blues_tempo', 90);
  const [playChords, setPlayChords] = usePersistentState('gt_blues_chords', true);
  const [hearClick, setHearClick] = usePersistentState('gt_blues_click', false);
  const [currentBar, setCurrentBar] = useState(0);
  const [activeSub, setActiveSub] = useState(-1);
  const [strumHistory, setStrumHistory] = useState([]);

  const key = KEYS.includes(selectedKey) ? selectedKey : 'A';
  const pattern = PATTERNS[patternId] || PATTERNS.shuffle;

  // Settings read by the audio scheduler, which runs outside React.
  const settingsRef = useRef({ key, pattern, playChords });
  useEffect(() => {
    settingsRef.current = { key, pattern, playChords };
  }, [key, pattern, playChords]);
  const barRef = useRef(-1);

  const trainer = useTimingTrainer({
    metronomeOptions: { tempo, subdivision: 1, volume: hearClick ? 0.5 : 0 },
    onStep: (tick, time, api) => {
      if (tick % TICKS_PER_SUB !== 0) return;
      const sub = tick / TICKS_PER_SUB; // 0–11
      if (sub === 0) barRef.current = (barRef.current + 1) % PROGRESSION.length;
      const bar = barRef.current;
      api.atTime(time, () => {
        setCurrentBar(bar);
        setActiveSub(sub);
      });

      const { key: k, pattern: p, playChords: chords } = settingsRef.current;
      const stroke = p.steps[sub];
      if (!stroke) return;
      if (chords) {
        const isDown = stroke === 'D';
        playChordHit(chordFor(k, PROGRESSION[bar]).voicing, time, isDown, isDown ? 0.22 : 0.12);
      }
      api.addTarget({ time, bar, sub });
    },
    onGrade: (grade, target, offsets) => {
      if (!target || grade === 'MISS') return;
      setStrumHistory((prev) => [{ grade, bar: target.bar, sub: target.sub, offsets }, ...prev].slice(0, 16));
    },
  });

  const resetPlayback = () => {
    barRef.current = -1;
    setCurrentBar(0);
    setActiveSub(-1);
    setStrumHistory([]);
  };

  const togglePlay = () => {
    if (trainer.isPlaying) {
      trainer.stop();
      resetPlayback();
    } else {
      resetPlayback();
      trainer.metronome.setTempo(tempo);
      trainer.metronome.setVolume(hearClick ? 0.5 : 0);
      trainer.start();
    }
  };

  const handlePatternChange = (next) => {
    setPatternId(next);
    trainer.resetTargets();
    setStrumHistory([]);
  };

  const handleTempoChange = (value) => {
    setTempo(value);
    trainer.metronome.setTempo(value);
  };

  const handleClickToggle = (on) => {
    setHearClick(on);
    trainer.metronome.setVolume(on ? 0.5 : 0);
  };

  const pickRandomKey = () => {
    const others = KEYS.filter((k) => k !== key);
    setSelectedKey(others[Math.floor(Math.random() * others.length)]);
  };

  const keyIndex = NOTES.indexOf(key);
  const activeDegree = PROGRESSION[currentBar];
  const activeChord = chordFor(key, activeDegree);
  const scale = BLUES_SCALE.map((i) => (keyIndex + i) % 12);
  const blueNote = (keyIndex + 6) % 12;

  const lastHit = strumHistory.find((h) => h.offsets);
  const lastOffset = lastHit?.offsets.compensatedMs;
  const livePosition = isGuitarConnected && liveMidi !== null ? getTabPosition(liveMidi) : null;

  const getNote = (stringIndex, fret) => {
    const noteIndex = (STRING_ROOTS[stringIndex] + fret) % 12;
    if (!scale.includes(noteIndex)) return null;
    const isRoot = noteIndex === keyIndex;
    const isBlue = noteIndex === blueNote;
    return {
      label: isRoot ? key : isBlue ? 'b5' : NOTES[noteIndex],
      variant: isRoot ? 'root' : isBlue ? 'blue' : 'scale',
      chord: activeChord.tones.includes(noteIndex),
      title: `${NOTES[noteIndex]} (${getIntervalName(noteIndex, keyIndex)}) · fret ${fret}`,
    };
  };

  return (
    <div className={styles.bluesCoachContainer}>
      {/* Setup */}
      <section className={`glass-panel ${styles.panel}`}>
        <div className={styles.topControlRow}>
          <ChipGroup
            label="Key"
            options={KEY_OPTIONS}
            value={key}
            onChange={setSelectedKey}
            actions={
              <button type="button" className={styles.linkBtn} onClick={pickRandomKey}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  casino
                </span>
                Random
              </button>
            }
          />
          <ChipGroup label="Strumming" options={PATTERN_OPTIONS} value={patternId} onChange={handlePatternChange} />
        </div>
        <p className={styles.patternDescription}>{pattern.description}</p>

        <div className={styles.transport}>
          <label className={styles.tempoControl}>
            <span className={styles.rowBetween}>
              <span className="eyebrow">Tempo</span>
              <span className={styles.tempoValue}>{tempo} BPM</span>
            </span>
            <input
              type="range"
              min="50"
              max="200"
              value={tempo}
              onChange={(e) => handleTempoChange(parseInt(e.target.value, 10))}
            />
          </label>
          <div className={styles.toggles}>
            <Toggle id="blues-chords" checked={playChords} onChange={setPlayChords} label="Backing chords" />
            <Toggle id="blues-click" checked={hearClick} onChange={handleClickToggle} label="Metronome click" />
          </div>
          <Button onClick={togglePlay} variant={trainer.isPlaying ? 'secondary' : 'primary'} className={styles.playBtn}>
            {trainer.isPlaying ? 'Stop Backing' : 'Start Backing'}
          </Button>
        </div>
      </section>

      {/* 12-bar progression */}
      <section className={`glass-panel ${styles.panel}`}>
        <div className={styles.panelHeader}>
          <h3>12-Bar Progression</h3>
          <div className={styles.panelHeaderStats}>
            <span>
              Chord <strong>{activeChord.name}</strong> ({activeDegree})
            </span>
            <span>
              Bar <strong>{trainer.isPlaying ? currentBar + 1 : '–'}</strong> / 12
            </span>
          </div>
        </div>

        <div className={styles.progressionMatrix}>
          {PROGRESSION.map((degree, idx) => {
            const isActive = trainer.isPlaying && currentBar === idx;
            return (
              <div key={idx} className={`${styles.progressionBar} ${isActive ? styles.activeProgressionBar : ''}`}>
                <span className={styles.barNumber}>{idx + 1}</span>
                <span className={styles.chordDegreeLabel}>{degree}</span>
                <span className={styles.chordNameLabel}>{chordFor(key, degree).name}</span>
                {isActive && (
                  <div className={styles.visualBarProgress}>
                    <div className={styles.barProgressFill} style={{ width: `${((activeSub + 1) / 12) * 100}%` }} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Strumming */}
      <section className={`glass-panel ${styles.panel}`}>
        <div className={styles.panelHeader}>
          <h3>Strumming</h3>
        </div>

        <div className={styles.sequencerContainer}>
          <div className={styles.sequencerGrid}>
            {pattern.steps.map((stroke, idx) => {
              const userStrum = strumHistory.find((h) => h.bar === currentBar && h.sub === idx);
              return (
                <div
                  key={idx}
                  className={[
                    styles.sequencerStep,
                    stroke && styles.targetSeqStep,
                    trainer.isPlaying && activeSub === idx && styles.activeSeqStep,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <span className={styles.seqLabel}>{idx % 3 === 0 ? idx / 3 + 1 : SUB_LABELS[(idx % 3) - 1]}</span>
                  {stroke && (
                    <span className={styles.seqArrow} aria-label={stroke === 'D' ? 'down' : 'up'}>
                      {STROKE_ARROW[stroke]}
                    </span>
                  )}
                  {userStrum && (
                    <div className={`${styles.userStrumMarker} ${styles[`userStrum_${userStrum.grade}`]}`}>
                      {userStrum.offsets
                        ? `${userStrum.offsets.compensatedMs > 0 ? '+' : ''}${userStrum.offsets.compensatedMs}ms`
                        : 'MISS'}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {isGuitarConnected ? (
          <>
            <TrainerStats
              streak={trainer.streak}
              maxStreak={trainer.maxStreak}
              accuracy={trainer.accuracy}
              feedback={trainer.feedback}
            />

            <div className={styles.deviationMeterContainer}>
              <div className={styles.rowBetween}>
                <span className="eyebrow">Timing deviation</span>
                {lastHit ? (
                  <span className={styles[`text${lastHit.grade}`]}>
                    {lastOffset > 0 ? '+' : ''}
                    {lastOffset} ms
                  </span>
                ) : (
                  <span className={styles.muted}>Waiting for your first strum…</span>
                )}
              </div>

              <div className={styles.deviationBar}>
                <div className={styles.deviationZoneGood} />
                <div className={styles.deviationZonePerfect} />
                <div className={styles.deviationCenterLine} />
                {lastHit && (
                  <div
                    className={styles.deviationPointer}
                    style={{ left: `${Math.min(100, Math.max(0, 50 + (lastOffset / 300) * 100))}%` }}
                  />
                )}
              </div>

              <div className={styles.deviationLabels}>
                <span>−150 ms early</span>
                <span>On time</span>
                <span>+150 ms late</span>
              </div>

              {lastHit && Math.abs(lastOffset) > 30 && (
                <p className={styles.calibrationTip}>
                  Your strums are landing <strong>{lastOffset > 0 ? 'late' : 'early'}</strong>. If you are sure you are on
                  the beat, use <strong>Auto-calibrate</strong> below.
                </p>
              )}
            </div>
          </>
        ) : (
          <ConnectNotice>Connect your guitar from the tools button to have your strumming graded.</ConnectNotice>
        )}
      </section>

      {/* Fretboard */}
      <section className={`glass-panel ${styles.panel}`}>
        <div className={styles.panelHeader}>
          <div>
            <h3>{key} Blues Scale</h3>
            <p className={styles.muted}>
              Solo over the changes: squares are tones of the current chord ({activeChord.name}).
            </p>
          </div>
          {isGuitarConnected && liveMidi !== null && (
            <div className={styles.liveDetectedNote}>
              Playing <strong>{NOTES[liveMidi % 12]}</strong>
            </div>
          )}
        </div>

        <ul className={styles.fretboardLegend}>
          <li>
            <span className={`${styles.legendIcon} ${styles.legendRoot}`} /> Root
          </li>
          <li>
            <span className={`${styles.legendIcon} ${styles.legendBlue}`} /> Blue note (b5)
          </li>
          <li>
            <span className={styles.legendIcon} /> Scale note
          </li>
          <li>
            <span className={`${styles.legendIcon} ${styles.legendChord}`} /> {activeChord.name} chord tone
          </li>
        </ul>

        <Fretboard
          numFrets={FRETBOARD_FRETS}
          getNote={getNote}
          livePosition={livePosition}
          ariaLabel={`${key} blues scale with ${activeChord.name} chord tones`}
        />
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

export default BluesCoach;
