import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { Subdivision, Workout, WorkoutBlock } from '../domain/types';
import { EXERCISE_MAP } from '../data/exercises';
import { getStageById } from '../data/stages';
import { SONG_MAP } from '../data/songs';
import { buildDailyStageWorkout, getExerciseStats, songToBlock } from '../domain/progress';
import { playTimerCompleteChime } from '../audio/chime';
import { usePractice } from '../state/store';
import { useWakeLock } from '../state/useWakeLock';
import { Badge, Button, Card, ProgressBar } from '../components/ui/Primitives';
import { BpmSparkline } from '../components/ui/BpmSparkline';
import { CagedStepper } from '../components/fretboard/CagedStepper';
import { MetronomeDeck } from '../components/metronome/MetronomeDeck';
import { TabPlayer } from '../components/tabs/TabPlayer';
import { parseAsciiTabToBars, type TabTrack } from '../domain/tabModel';
import { formatTuningSummary, normalizeGuitarTuning } from '../domain/tuning';
import { exportTabDocumentToPdf } from '../domain/pdf/exportTabPdf';
import styles from './SessionPage.module.css';

function formatClock(totalSeconds: number): string {
  const abs = Math.abs(totalSeconds);
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  const prefix = totalSeconds < 0 ? '+' : '';
  return `${prefix}${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface BlockRunnerProps {
  block: WorkoutBlock;
  isLastStep: boolean;
  onComplete: () => void;
}

function ActiveBlockRunner({ block, isLastStep, onComplete }: BlockRunnerProps) {
  const { data, logBpm, rememberExerciseBpm, setMetronomeSound, updateSongProgress } = usePractice();
  const [bpm, setBpm] = useState<number>(() => data.lastBpmByExercise[block.exerciseId] ?? block.defaultBpm);
  const [subdivision, setSubdivision] = useState<Subdivision>(block.subdivision);
  const [secondsLeft, setSecondsLeft] = useState<number>(block.durationMin * 60);
  const [timerRunning, setTimerRunning] = useState(false);
  const [isEditingTab, setIsEditingTab] = useState(false);
  const [tabDraft, setTabDraft] = useState(block.tab ?? '');

  const playableBlockTrack: TabTrack | null = useMemo(() => {
    const resolvedTuning = normalizeGuitarTuning(block.tabTuning);
    const bars =
      block.tabBars && block.tabBars.length > 0
        ? block.tabBars
        : block.tab
          ? parseAsciiTabToBars(block.tab, resolvedTuning)
          : [];
    if (bars.length === 0) return null;
    return {
      id: `session-track-${block.id}`,
      name: block.title,
      role: 'custom',
      bpm,
      tuning: resolvedTuning,
      rawAscii: block.tab ?? '',
      bars,
    };
  }, [block.id, block.tab, block.tabBars, block.tabTuning, block.title, bpm]);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        const next = prev - 1;
        if (prev > 0 && next === 0) {
          playTimerCompleteChime();
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const stats = getExerciseStats(block.exerciseId, data.bpmLogs);
  const totalBlockSec = Math.max(60, block.durationMin * 60);
  const timerPercent = Math.min(100, Math.max(0, ((totalBlockSec - secondsLeft) / totalBlockSec) * 100));

  const handleBpmChange = (nextBpm: number) => {
    setBpm(nextBpm);
    rememberExerciseBpm(block.exerciseId, nextBpm);
  };

  const handleSavePersonalTab = () => {
    if (block.songId && block.songPart) {
      updateSongProgress(
        block.songId,
        block.songPart === 'rhythm' ? { rhythmTab: tabDraft } : { soloTab: tabDraft },
      );
    }
    setIsEditingTab(false);
  };

  return (
    <>
      <Card className={styles.timerCard}>
        <div className={styles.timerRow}>
          <div className={styles.clockWrap}>
            <span className={`${styles.clockDigits} mono-tabular ${secondsLeft <= 0 ? styles.clockDone : ''}`}>
              {formatClock(secondsLeft)}
            </span>
            <span className={styles.clockLabel}>
              {secondsLeft <= 0 ? 'Time up — finish your phrase!' : `Target ${block.durationMin} min`}
            </span>
          </div>

          <div className={styles.timerBtns}>
            <Button
              variant={timerRunning ? 'secondary' : 'primary'}
              size="md"
              icon={timerRunning ? 'pause' : 'timer'}
              onClick={() => setTimerRunning((r) => !r)}
            >
              {timerRunning ? 'Pause' : 'Start Timer'}
            </Button>
            <Button variant="secondary" size="md" onClick={() => setSecondsLeft((s) => s + 60)}>
              +1m
            </Button>
            <Button
              variant="ghost"
              size="md"
              icon="replay"
              onClick={() => {
                setSecondsLeft(block.durationMin * 60);
                setTimerRunning(false);
              }}
              aria-label="Reset exercise timer"
            />
            <Button
              variant="primary"
              size="md"
              icon="check_circle"
              onClick={() => {
                setTimerRunning(false);
                onComplete();
              }}
            >
              {isLastStep ? 'Finish Session' : 'Done & Next'}
            </Button>
          </div>
        </div>
        <ProgressBar
          percent={timerPercent}
          tone={secondsLeft <= 0 ? 'success' : 'accent'}
          label="Exercise timer progress"
        />
      </Card>

      <div className={styles.cockpitGrid}>
        <div className={styles.leftCol}>
          <MetronomeDeck
            key={block.id}
            bpm={bpm}
            subdivision={subdivision}
            beatsPerBar={block.beatsPerBar}
            soundType={data.metronomeSound}
            onBpmChange={handleBpmChange}
            onSubdivisionChange={setSubdivision}
            onSoundChange={setMetronomeSound}
            onLogBpm={(loggedBpm, sub) => logBpm(block.exerciseId, loggedBpm, sub)}
            personalBestBpm={stats.bestBpm}
            graduationBpm={block.graduationBpm}
          />

          {stats.history.length >= 2 && (
            <Card className={styles.trendCard}>
              <div>
                <div className={styles.trendLabel}>
                  BPM Progression ({stats.logCount} {stats.logCount === 1 ? 'log' : 'logs'})
                </div>
                <div className={`${styles.trendSub} mono-tabular`}>
                  Best: {stats.bestBpm} BPM · Latest: {stats.latestBpm} BPM
                </div>
              </div>
              <BpmSparkline entries={stats.history} targetBpm={block.graduationBpm} />
            </Card>
          )}
        </div>

        <Card className={styles.refCard}>
          <div className={styles.refHead}>
            <div>
              <h2 className={styles.refTitle}>Coaching Cues &amp; Reference Tab</h2>
              {block.subtitle && <p className={styles.refSub}>{block.subtitle}</p>}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
              {!playableBlockTrack && block.tab && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="picture_as_pdf"
                  onClick={() =>
                    void exportTabDocumentToPdf({
                      title: block.title,
                      subtitle: block.subtitle,
                      tuning: formatTuningSummary(normalizeGuitarTuning(block.tabTuning ?? data.guitarTuning)),
                      guitarTuning: normalizeGuitarTuning(block.tabTuning ?? data.guitarTuning),
                      bpm,
                      notes: block.cues,
                      tracks: [{ name: block.title, bpm, bars: [], rawAscii: block.tab }],
                    })
                  }
                >
                  Export PDF
                </Button>
              )}
              {block.songId && (
                <Button variant="secondary" size="sm" icon="edit_note" onClick={() => setIsEditingTab((v) => !v)}>
                  {isEditingTab ? 'Cancel' : block.tab ? 'Edit My Tab' : 'Paste UG Tab'}
                </Button>
              )}
            </div>
          </div>

          <ul className={styles.cueList}>
            {block.cues.map((cue, idx) => (
              <li key={idx} className={styles.cueItem}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  check_small
                </span>
                <span>{cue}</span>
              </li>
            ))}
          </ul>

          {isEditingTab ? (
            <div className={styles.tabEditor}>
              <textarea
                rows={9}
                className={styles.tabTextarea}
                value={tabDraft}
                onChange={(e) => setTabDraft(e.target.value)}
                placeholder="Paste your ASCII guitar tab from Ultimate Guitar here (stored privately in your browser)..."
              />
              <div className={styles.tabEditorActions}>
                <Button variant="primary" size="sm" icon="save" onClick={handleSavePersonalTab}>
                  Save Personal Tab
                </Button>
              </div>
            </div>
          ) : playableBlockTrack ? (
            <TabPlayer
              key={playableBlockTrack.id}
              track={playableBlockTrack}
              songTitle={block.title}
              songSubtitle={block.subtitle}
              notes={block.cues}
              onUpdateTrack={() => {
                // Read-only inside active session runner; edit via Routine Builder or Tab Builder
              }}
            />
          ) : block.tab ? (
            <pre className={`${styles.tabBlock} mono-tabular`} tabIndex={0}>
              {block.tab}
            </pre>
          ) : block.songId ? (
            <div className={styles.emptyTabHint}>
              No personal tab saved yet. Open Ultimate Guitar or Songsterr below, or paste your ASCII tab here for
              offline practice.
            </div>
          ) : null}

          {block.links && block.links.length > 0 && (
            <div className={styles.linksRow}>
              {block.links.map((link) => (
                <a
                  key={link.url}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.extLink}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    open_in_new
                  </span>
                  {link.label}
                </a>
              ))}
            </div>
          )}
        </Card>
      </div>

      {block.caged && (
        <Card>
          <CagedStepper config={block.caged} />
        </Card>
      )}
    </>
  );
}

export default function SessionPage() {
  const { workoutId, songId, part } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { data, recordSession } = usePractice();
  const wakeLock = useWakeLock();

  const workout: Workout | null = useMemo(() => {
    if (songId) {
      const song = SONG_MAP.get(songId);
      if (!song) return null;
      const songPart: 'rhythm' | 'solo' = part === 'solo' ? 'solo' : 'rhythm';
      const block = songToBlock(song, songPart, data.songProgress[song.id], 15);
      return {
        id: `song-${song.id}-${songPart}`,
        name: `${song.title} (${songPart === 'rhythm' ? 'Rhythm' : 'Solo'})`,
        description: song.artist,
        blocks: [block],
        updatedAt: '',
      };
    }
    if (!workoutId || workoutId === 'daily') {
      const stage = getStageById(data.activeStageId);
      const activeSong = SONG_MAP.get(data.activeSongId);
      return buildDailyStageWorkout(stage, data, EXERCISE_MAP, activeSong);
    }
    return data.customWorkouts.find((w) => w.id === workoutId) ?? null;
  }, [workoutId, songId, part, data]);

  const initialStep = Math.max(0, Number(searchParams.get('step') ?? 0) || 0);
  const [stepIndex, setStepIndex] = useState(initialStep);
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => new Set());
  const [startedAtMs] = useState<number>(() => Date.now());
  const [finishedSummary, setFinishedSummary] = useState<{ elapsedMin: number; completedCount: number } | null>(null);

  const activeBlock = workout?.blocks[stepIndex] ?? workout?.blocks[0] ?? null;

  if (!workout || !activeBlock) {
    return (
      <Card>
        <h1>Workout not found</h1>
        <p style={{ marginBlock: 'var(--space-3)', color: 'var(--text-secondary)' }}>
          This workout no longer exists. Head back to Today or the Routine Builder.
        </p>
        <Button variant="primary" onClick={() => navigate('/')}>
          Back to Today
        </Button>
      </Card>
    );
  }

  const handleCompleteAndNext = () => {
    const nextDone = new Set(completedIds);
    nextDone.add(activeBlock.id);
    setCompletedIds(nextDone);

    if (stepIndex < workout.blocks.length - 1) {
      setStepIndex(stepIndex + 1);
      return;
    }

    const elapsedSec = Math.max(60, Math.round((Date.now() - startedAtMs) / 1000));
    recordSession({
      workoutId: workout.id,
      workoutName: workout.name,
      durationSec: elapsedSec,
      completedBlockIds: Array.from(nextDone),
    });
    setFinishedSummary({
      elapsedMin: Math.max(1, Math.round(elapsedSec / 60)),
      completedCount: nextDone.size,
    });
  };

  if (finishedSummary) {
    return (
      <Card className={styles.summaryCard}>
        <Badge tone="success">Session Complete</Badge>
        <h1 className={styles.summaryTitle}>{workout.name}</h1>
        <p className={styles.summarySub}>
          Logged {finishedSummary.completedCount} of {workout.blocks.length} exercises (~{finishedSummary.elapsedMin}{' '}
          min). Keep showing up daily!
        </p>
        <div className={styles.summaryActions}>
          <Button variant="primary" size="md" icon="home" onClick={() => navigate('/')}>
            Back to Today
          </Button>
          <Button variant="secondary" size="md" icon="school" onClick={() => navigate('/curriculum')}>
            Check Stage Progress
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.topBar}>
        <div className={styles.topLeft}>
          <Button variant="ghost" size="sm" icon="arrow_back" onClick={() => navigate(-1)}>
            Exit
          </Button>
          <div>
            <div className={styles.workoutKicker}>{workout.name}</div>
            <h1 className={styles.blockHeading}>{activeBlock.title}</h1>
          </div>
        </div>

        <div className={styles.topRight}>
          {(activeBlock.category === 'gallop' ||
            activeBlock.category === 'rhythm' ||
            activeBlock.category === 'picking') && (
            <Button
              variant="secondary"
              size="sm"
              icon="graphic_eq"
              onClick={() => {
                const pattern =
                  activeBlock.category === 'gallop'
                    ? 'gallop'
                    : activeBlock.category === 'rhythm'
                      ? 'downpicking'
                      : 'sixteenths';
                navigate(`/exercises?pattern=${pattern}`);
              }}
            >
              Rhythm Sync
            </Button>
          )}
          {wakeLock.isSupported && (
            <Button
              variant={wakeLock.isActive ? 'primary' : 'secondary'}
              size="sm"
              icon={wakeLock.isActive ? 'visibility' : 'bedtime'}
              onClick={wakeLock.toggle}
              title="Prevent your screen from turning off while playing"
            >
              {wakeLock.isActive ? 'Screen Awake' : 'Wake Lock'}
            </Button>
          )}
        </div>
      </header>

      <nav className={styles.stepStrip} aria-label="Workout exercises">
        {workout.blocks.map((blk, idx) => {
          const isCurrent = idx === stepIndex;
          const isDone = completedIds.has(blk.id);
          return (
            <button
              key={blk.id}
              type="button"
              className={`${styles.stepPill} ${isCurrent ? styles.stepCurrent : ''} ${isDone ? styles.stepDone : ''}`}
              onClick={() => setStepIndex(idx)}
            >
              <span className="mono-tabular">{idx + 1}.</span> {blk.title}
            </button>
          );
        })}
      </nav>

      <ActiveBlockRunner
        key={activeBlock.id}
        block={activeBlock}
        isLastStep={stepIndex >= workout.blocks.length - 1}
        onComplete={handleCompleteAndNext}
      />
    </div>
  );
}
