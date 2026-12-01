import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { getTuningStringLabels } from '../../domain/tuning';
import {
  BEND_INTERVALS,
  BEND_PRECISION_TOLERANCE_CENTS,
  BendIntonationTracker,
  createBendPrompt,
  type BendEvaluationSnapshot,
  type BendIntervalId,
  type BendMode,
  type BendPrecisionId,
  type BendPrompt,
} from '../../domain/bending';
import { playBendReference, TargetPitchDrone } from '../../audio/bendReferenceAudio';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useLivePitch } from '../../state/useLivePitch';
import { usePractice } from '../../state/store';
import { Badge, Card, SegmentedControl } from '../ui/Primitives';
import { BendFretboardSvg } from './BendFretboardSvg';
import { BendMeterCard } from './BendMeterCard';
import styles from './BendingDrill.module.css';

type StringFilter = 'all' | 0 | 1 | 2 | 3;

const STRING_FILTERS: readonly { value: StringFilter; label: string; unisonAllowed: boolean }[] = [
  { value: 'all', label: 'All Strings', unisonAllowed: true },
  { value: 0, label: 'e (1)', unisonAllowed: false },
  { value: 1, label: 'B (2)', unisonAllowed: true },
  { value: 2, label: 'G (3)', unisonAllowed: true },
  { value: 3, label: 'D (4)', unisonAllowed: true },
];

const TRACE_MAX_POINTS = 48;

const INITIAL_EVAL: BendEvaluationSnapshot = {
  zone: 'idle',
  centsAboveBase: null,
  centsError: null,
  holdProgress: 0,
  justLocked: false,
  sawBendRamp: false,
  lockedErrorCents: null,
};

interface SessionStats {
  completed: number;
  streak: number;
  bestStreak: number;
  errors: number[];
}

const EMPTY_STATS: SessionStats = {
  completed: 0,
  streak: 0,
  bestStreak: 0,
  errors: [],
};

export interface BendingDrillProps {
  readonly initialMode?: BendMode;
  readonly initialIntervalId?: BendIntervalId | 'mix';
  readonly initialPrecision?: BendPrecisionId;
}

/**
 * Interactive Guitar Bend Intonation Trainer supporting Regular Bends (¼, ½, Full, 1½, 2-step)
 * and Unison Bends (½, Full, 1½) with low-latency Fractal AM4 / CoreAudio pitch tracking.
 */
export function BendingDrill({
  initialMode = 'regular',
  initialIntervalId = 'full',
  initialPrecision = 'standard',
}: BendingDrillProps = {}) {
  const { data } = usePractice();
  const guitarTuning = data.guitarTuning;
  const stringLabels = useMemo(() => getTuningStringLabels(guitarTuning), [guitarTuning]);
  const [mode, setMode] = useState<BendMode>(initialMode);
  const [intervalId, setIntervalId] = useState<BendIntervalId | 'mix'>(initialIntervalId);
  const [stringFilter, setStringFilter] = useState<StringFilter>('all');
  const [precision, setPrecision] = useState<BendPrecisionId>(initialPrecision);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [listenEnabled, setListenEnabled] = useState(false);
  const [droneEnabled, setDroneEnabled] = useState(false);

  const [prompt, setPrompt] = useState<BendPrompt>(() =>
    createBendPrompt({
      mode: initialMode,
      intervalId: initialIntervalId,
      stringFilter: 'all',
      tuning: guitarTuning,
    }),
  );
  const [evalSnap, setEvalSnap] = useState<BendEvaluationSnapshot>(INITIAL_EVAL);
  const [trace, setTrace] = useState<number[]>([]);
  const [stats, setStats] = useState<SessionStats>(EMPTY_STATS);
  const [announcement, setAnnouncement] = useState('');

  const toleranceCents = BEND_PRECISION_TOLERANCE_CENTS[precision];
  const trackerRef = useRef<BendIntonationTracker>(new BendIntonationTracker(prompt, toleranceCents));
  const droneRef = useRef<TargetPitchDrone>(new TargetPitchDrone());
  const autoNextTimerRef = useRef<number | null>(null);
  const precisionSelectId = useId();

  const clearAutoNext = useCallback(() => {
    if (autoNextTimerRef.current !== null) {
      window.clearTimeout(autoNextTimerRef.current);
      autoNextTimerRef.current = null;
    }
  }, []);

  const loadNewPrompt = useCallback(
    (nextMode: BendMode, nextInterval: BendIntervalId | 'mix', nextString: StringFilter, prevId?: string) => {
      clearAutoNext();
      const next = createBendPrompt({
        mode: nextMode,
        intervalId: nextInterval,
        stringFilter: nextString,
        tuning: guitarTuning,
        previousId: prevId,
      });
      setPrompt(next);
      trackerRef.current.setPrompt(next, toleranceCents);
      setEvalSnap(INITIAL_EVAL);
      setTrace([]);
    },
    [clearAutoNext, guitarTuning, toleranceCents],
  );

  useEffect(() => {
    trackerRef.current.setTolerance(toleranceCents);
  }, [toleranceCents]);

  useEffect(() => {
    const drone = droneRef.current;
    if (droneEnabled) {
      void drone.start(prompt.targetMidiExact);
    } else {
      drone.stop();
    }
  }, [droneEnabled, prompt.targetMidiExact]);

  useEffect(() => {
    const drone = droneRef.current;
    return () => {
      clearAutoNext();
      drone.stop();
    };
  }, [clearAutoNext]);

  const handleModeChange = (nextMode: BendMode) => {
    const safeInterval =
      nextMode === 'unison' &&
      intervalId !== 'mix' &&
      !BEND_INTERVALS.find((b) => b.id === intervalId)?.supportedInUnison
        ? 'full'
        : intervalId;
    const safeString: StringFilter = nextMode === 'unison' && stringFilter === 0 ? 'all' : stringFilter;
    setMode(nextMode);
    setIntervalId(safeInterval);
    setStringFilter(safeString);
    loadNewPrompt(nextMode, safeInterval, safeString, prompt.id);
  };

  const handleIntervalChange = (nextInterval: BendIntervalId | 'mix') => {
    setIntervalId(nextInterval);
    loadNewPrompt(mode, nextInterval, stringFilter, prompt.id);
  };

  const handleStringChange = (nextString: StringFilter) => {
    setStringFilter(nextString);
    loadNewPrompt(mode, intervalId, nextString, prompt.id);
  };

  const handleNextPrompt = useCallback(() => {
    loadNewPrompt(mode, intervalId, stringFilter, prompt.id);
  }, [intervalId, loadNewPrompt, mode, prompt.id, stringFilter]);

  const handleRetrySame = () => {
    clearAutoNext();
    trackerRef.current.reset();
    setEvalSnap(INITIAL_EVAL);
    setTrace([]);
  };

  const pitch = useLivePitch(listenEnabled, {
    onPitchSample: (_midiNote, compensatedAtMs, frequencyHz) => {
      const snap = trackerRef.current.update(frequencyHz, compensatedAtMs);
      setEvalSnap(snap);

      if (snap.centsAboveBase !== null) {
        setTrace((prev) => {
          const next = [...prev, snap.centsAboveBase!];
          return next.length > TRACE_MAX_POINTS ? next.slice(next.length - TRACE_MAX_POINTS) : next;
        });
      }

      if (snap.justLocked) {
        const err = snap.lockedErrorCents ?? 0;
        setStats((prev) => {
          const nextStreak = prev.streak + 1;
          return {
            completed: prev.completed + 1,
            streak: nextStreak,
            bestStreak: Math.max(prev.bestStreak, nextStreak),
            errors: [...prev.errors.slice(-29), err],
          };
        });
        setAnnouncement(
          `Locked in tune: ${prompt.interval.label} to ${prompt.targetNoteName}, ${err >= 0 ? '+' : ''}${err.toFixed(1)} cents.`,
        );
        if (autoAdvance) {
          clearAutoNext();
          autoNextTimerRef.current = window.setTimeout(() => {
            autoNextTimerRef.current = null;
            handleNextPrompt();
          }, 1150);
        }
      }
    },
  });

  const avgAbsError =
    stats.errors.length > 0
      ? stats.errors.reduce((sum, e) => sum + Math.abs(e), 0) / stats.errors.length
      : null;
  const avgSignedError =
    stats.errors.length > 0
      ? stats.errors.reduce((sum, e) => sum + e, 0) / stats.errors.length
      : 0;
  const tendencyLabel =
    stats.errors.length === 0
      ? '—'
      : Math.abs(avgSignedError) <= 3.5
        ? 'Dead Center'
        : avgSignedError < 0
          ? `Tends Flat (${avgSignedError.toFixed(1)}¢)`
          : `Tends Sharp (+${avgSignedError.toFixed(1)}¢)`;

  const { inputShortLabel } = getRuntimeCapabilities();
  const statusText = !listenEnabled
    ? `Click Start Listening to connect ${inputShortLabel}`
    : evalSnap.zone === 'locked'
      ? `Nailed! (${(evalSnap.lockedErrorCents ?? 0) >= 0 ? '+' : ''}${(evalSnap.lockedErrorCents ?? 0).toFixed(1)}¢)`
      : evalSnap.zone === 'in-tune'
        ? `Hold steady… (${Math.round(evalSnap.holdProgress * 100)}%)`
        : evalSnap.zone === 'sharp'
          ? `Sharp +${Math.round(evalSnap.centsError ?? 0)}¢ — ease back`
          : evalSnap.zone === 'below'
            ? `Flat ${Math.round(evalSnap.centsError ?? 0)}¢ — push up`
            : mode === 'unison'
              ? `Play ${prompt.anchorStringLabel}-${prompt.anchorFret} + bend ${prompt.bendStringLabel}-${prompt.bendFret}`
              : `Pluck ${prompt.bendStringLabel}-${prompt.bendFret} and bend ${prompt.interval.label}`;

  return (
    <div className={styles.drill}>
      <Card className={styles.toolbarCard}>
        <div className={styles.topControlRow}>
          <SegmentedControl<BendMode>
            ariaLabel="Select bending mode"
            value={mode}
            onChange={handleModeChange}
            options={[
              { value: 'regular', label: 'Regular Bend' },
              { value: 'unison', label: 'Unison Bend' },
            ]}
          />

          <div className={styles.actionGroup}>
            <button
              type="button"
              className={`${styles.toolBtn} ${listenEnabled ? styles.toolBtnPrimary : ''}`}
              aria-pressed={listenEnabled}
              onClick={() => {
                setListenEnabled((v) => !v);
                handleRetrySame();
              }}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {listenEnabled ? 'mic' : 'mic_off'}
              </span>
              <span>
                {pitch.isConnecting
                  ? `Connecting ${inputShortLabel}…`
                  : listenEnabled
                    ? `Listening (${inputShortLabel})`
                    : 'Start Listening'}
              </span>
            </button>

            <button
              type="button"
              className={styles.toolBtn}
              onClick={() => void playBendReference(prompt)}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                volume_up
              </span>
              <span>Hear Target</span>
            </button>

            <button
              type="button"
              className={`${styles.toolBtn} ${droneEnabled ? styles.toolBtnActive : ''}`}
              aria-pressed={droneEnabled}
              onClick={() => setDroneEnabled((v) => !v)}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                graphic_eq
              </span>
              <span>Drone</span>
            </button>

            <button type="button" className={styles.toolBtn} onClick={handleNextPrompt}>
              <span className="material-symbols-outlined" aria-hidden="true">
                skip_next
              </span>
              <span>Next</span>
            </button>
          </div>
        </div>

        <div className={styles.filterRow}>
          <div className={styles.chipCluster} role="group" aria-label="Bend distance">
            {BEND_INTERVALS.map((spec) => {
              const unavailable = mode === 'unison' && !spec.supportedInUnison;
              return (
                <button
                  key={spec.id}
                  type="button"
                  disabled={unavailable}
                  title={unavailable ? 'Not available in Unison Bend mode' : undefined}
                  className={`${styles.chipBtn} ${intervalId === spec.id ? styles.chipBtnActive : ''}`}
                  aria-pressed={intervalId === spec.id}
                  onClick={() => handleIntervalChange(spec.id)}
                >
                  <span>{spec.label}</span>
                  <span className={`${styles.chipSub} mono-tabular`}>+{spec.cents}¢</span>
                </button>
              );
            })}
            <button
              type="button"
              className={`${styles.chipBtn} ${intervalId === 'mix' ? styles.chipBtnActive : ''}`}
              aria-pressed={intervalId === 'mix'}
              onClick={() => handleIntervalChange('mix')}
            >
              <span>Random Mix</span>
            </button>
          </div>

          <div className={styles.secondaryFilters}>
            <div className={styles.chipCluster} role="group" aria-label="Target string">
              {STRING_FILTERS.map((sf) => {
                const unavailable = mode === 'unison' && !sf.unisonAllowed;
                const label =
                  sf.value === 'all'
                    ? sf.label
                    : `${stringLabels[sf.value] ?? sf.label} (${sf.value + 1})`;
                return (
                  <button
                    key={String(sf.value)}
                    type="button"
                    disabled={unavailable}
                    title={unavailable ? 'Not available in Unison Bend mode' : undefined}
                    className={`${styles.chipBtn} ${stringFilter === sf.value ? styles.chipBtnActive : ''}`}
                    aria-pressed={stringFilter === sf.value}
                    onClick={() => handleStringChange(sf.value)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className={styles.precisionWrap}>
              <label htmlFor={precisionSelectId} className={styles.inlineLabel}>
                Tolerance
              </label>
              <select
                id={precisionSelectId}
                className={styles.compactSelect}
                value={precision}
                onChange={(e) => setPrecision(e.target.value as BendPrecisionId)}
              >
                <option value="standard">Standard (±15¢)</option>
                <option value="studio">Studio (±8¢)</option>
              </select>
            </div>

            <button
              type="button"
              className={`${styles.chipBtn} ${autoAdvance ? styles.chipBtnActive : ''}`}
              aria-pressed={autoAdvance}
              onClick={() => setAutoAdvance((v) => !v)}
            >
              Auto-Next
            </button>
          </div>
        </div>

        <div className={styles.driverMetaRow}>
          {listenEnabled ? (
            <>
              {pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}
              <Badge tone={pitch.noteName ? 'info' : 'neutral'}>
                {pitch.noteName ? `Live: ${pitch.noteName} (${pitch.frequency.toFixed(1)} Hz)` : 'Waiting for guitar…'}
              </Badge>
              {pitch.error && <Badge tone="danger">{pitch.error}</Badge>}
            </>
          ) : (
            <Badge tone="neutral">Audio idle — click Start Listening to track bends</Badge>
          )}
        </div>
      </Card>

      <div className={styles.arenaGrid}>
        <Card className={styles.promptCard}>
          <div className={styles.promptHeader}>
            <div>
              <span className={styles.promptKicker}>
                {prompt.mode === 'unison' ? 'Unison Double-Stop Bend' : 'Single-String Bend'} ·{' '}
                {prompt.interval.label} (+{prompt.targetCents}¢)
              </span>
              <h2 className={styles.promptTitle}>
                {prompt.mode === 'unison' ? (
                  <>
                    Hold <span className="mono-tabular">{prompt.anchorStringLabel}-{prompt.anchorFret}</span> + Bend{' '}
                    <span className="mono-tabular">{prompt.bendStringLabel}-{prompt.bendFret}</span> →{' '}
                    <span className={styles.targetAccent}>{prompt.targetNoteName}</span>
                  </>
                ) : (
                  <>
                    Bend <span className="mono-tabular">{prompt.bendStringLabel}-{prompt.bendFret}</span> ({prompt.baseNoteName}) →{' '}
                    <span className={styles.targetAccent}>{prompt.targetNoteName}</span>
                  </>
                )}
              </h2>
            </div>
            <button type="button" className={styles.retryLinkBtn} onClick={handleRetrySame}>
              Retry
            </button>
          </div>

          <BendFretboardSvg prompt={prompt} zone={evalSnap.zone} tuning={guitarTuning} />

          <p className={styles.promptTip}>
            {prompt.mode === 'unison'
              ? `Strike ${prompt.anchorStringLabel}-${prompt.anchorFret} and ${prompt.bendStringLabel}-${prompt.bendFret} together. Push the ${prompt.bendStringLabel} string up ${prompt.interval.label.toLowerCase()} until the acoustic beat wobble completely disappears.`
              : `${prompt.interval.description}. Reinforce with 2–3 fingers behind fret ${prompt.bendFret} and rotate from the wrist.`}
          </p>
        </Card>

        <Card className={styles.meterCard}>
          <BendMeterCard
            prompt={prompt}
            evalSnap={evalSnap}
            trace={trace}
            traceMaxPoints={TRACE_MAX_POINTS}
            toleranceCents={toleranceCents}
            statusText={statusText}
            announcement={announcement}
          />
        </Card>
      </div>

      <Card className={styles.statsCard}>
        <div className={styles.statsRow}>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>Nailed</span>
            <strong className={`${styles.statValue} mono-tabular`}>{stats.completed}</strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>Streak</span>
            <strong className={`${styles.statValue} mono-tabular`}>
              {stats.streak} <span className={styles.statSub}>(best {stats.bestStreak})</span>
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>Avg Error</span>
            <strong className={`${styles.statValue} mono-tabular`}>
              {avgAbsError !== null ? `±${avgAbsError.toFixed(1)}¢` : '—'}
            </strong>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>Intonation Tendency</span>
            <strong className={`${styles.statValue} mono-tabular`}>{tendencyLabel}</strong>
          </div>
          <button
            type="button"
            className={styles.retryLinkBtn}
            onClick={() => setStats(EMPTY_STATS)}
            disabled={stats.completed === 0}
          >
            Reset Stats
          </button>
        </div>
      </Card>
    </div>
  );
}
