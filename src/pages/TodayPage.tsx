import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { EXERCISE_MAP } from '../data/exercises';
import { getStageById } from '../data/stages';
import { SONG_MAP } from '../data/songs';
import {
  buildDailyStageWorkout,
  getPracticeStreak,
  getStageProgress,
  getWeeklyMinutes,
  getWorkoutTotalMinutes,
} from '../domain/progress';
import { usePractice } from '../state/store';
import { Badge, Button, Card, ProgressBar, SegmentedControl } from '../components/ui/Primitives';
import styles from './TodayPage.module.css';

export default function TodayPage() {
  const navigate = useNavigate();
  const { data, setRoutineLength, graduateStage, upsertCustomWorkout } = usePractice();

  const stage = getStageById(data.activeStageId);
  const activeSong = SONG_MAP.get(data.activeSongId);
  const dailyWorkout = useMemo(
    () => buildDailyStageWorkout(stage, data, EXERCISE_MAP, activeSong),
    [stage, data, activeSong],
  );
  const stageProgress = useMemo(
    () => getStageProgress(stage, EXERCISE_MAP, data.bpmLogs),
    [stage, data.bpmLogs],
  );

  const totalMinutes = getWorkoutTotalMinutes(dailyWorkout);
  const streak = getPracticeStreak(data.sessions);
  const weeklyMin = getWeeklyMinutes(data.sessions);
  const pinnedWorkouts = data.customWorkouts.filter((w) => w.isPinned);

  const handleCloneToBuilder = () => {
    const id = `custom-${Date.now().toString(36)}`;
    upsertCustomWorkout({
      ...dailyWorkout,
      id,
      name: `${stage.title} (Custom)`,
      isBuiltIn: false,
      isPinned: true,
    });
    navigate(`/workouts?edit=${id}`);
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>Focused Daily Practice · Standard E</span>
          <h1 className={styles.title}>Stage {stage.stageNumber}: {stage.title}</h1>
          <p className={styles.subtitle}>{stage.focusSummary}</p>
        </div>

        <SegmentedControl
          ariaLabel="Routine duration preset"
          value={data.routineLength}
          onChange={setRoutineLength}
          options={[
            { value: 'quick', label: 'Quick (~30m)' },
            { value: 'full', label: 'Full (~55m)' },
          ]}
        />
      </header>

      <div className={styles.statsStrip}>
        <Card className={styles.statCard}>
          <span className={styles.statLabel}>Practice Streak</span>
          <span className={`${styles.statValue} mono-tabular`}>{streak} {streak === 1 ? 'day' : 'days'}</span>
        </Card>
        <Card className={styles.statCard}>
          <span className={styles.statLabel}>Last 7 Days</span>
          <span className={`${styles.statValue} mono-tabular`}>{weeklyMin} min</span>
        </Card>
        <Card className={styles.statCard}>
          <span className={styles.statLabel}>Stage Graduation</span>
          <span className={`${styles.statValue} mono-tabular`}>
            {stageProgress.completedCount}/{stageProgress.techniques.length} ready
          </span>
        </Card>
      </div>

      <Card className={styles.heroCard}>
        <div className={styles.heroTop}>
          <div>
            <div className={styles.badges}>
              <Badge tone="accent">Today&apos;s Focused Routine</Badge>
              <Badge tone="neutral">{dailyWorkout.blocks.length} blocks · {totalMinutes} min</Badge>
            </div>
            <h2 className={styles.heroTitle}>{stage.tagline}</h2>
          </div>

          <div className={styles.heroActions}>
            <Button variant="primary" size="lg" icon="play_arrow" onClick={() => navigate('/session/daily')}>
              Start Session
            </Button>
            <Button variant="secondary" size="md" icon="tune" onClick={handleCloneToBuilder}>
              Customize
            </Button>
          </div>
        </div>

        <ol className={styles.blockList}>
          {dailyWorkout.blocks.map((block, index) => {
            const lastBpm = data.lastBpmByExercise[block.exerciseId] ?? block.defaultBpm;
            return (
              <li key={block.id} className={styles.blockRow}>
                <span className={`${styles.stepIndex} mono-tabular`}>{index + 1}</span>
                <div className={styles.blockInfo}>
                  <div className={styles.blockTitle}>{block.title}</div>
                  <div className={styles.blockMeta}>
                    {block.mode === 'caged-stepper' ? 'CAGED C→A→G→E→D · ' : ''}
                    <span className="mono-tabular">{block.durationMin}m</span> ·{' '}
                    <span className="mono-tabular">{lastBpm} BPM</span>
                    {block.graduationBpm ? (
                      <>
                        {' '}
                        · Goal <span className="mono-tabular">{block.graduationBpm}</span>
                      </>
                    ) : null}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="play_arrow"
                  onClick={() => navigate(`/session/daily?step=${index}`)}
                >
                  Jump
                </Button>
              </li>
            );
          })}
        </ol>
      </Card>

      <div className={styles.twoCol}>
        <Card className={styles.sectionCard}>
          <div className={styles.cardHeader}>
            <div>
              <h2 className={styles.cardTitle}>3 Active Techniques</h2>
              <p className={styles.cardSub}>Practice daily until all 3 hit their Graduation BPM.</p>
            </div>
            {stageProgress.isReadyToGraduate && stage.stageNumber < 4 && (
              <Button variant="primary" size="sm" icon="workspace_premium" onClick={() => graduateStage(stage.id)}>
                Graduate → Stage {stage.stageNumber + 1}
              </Button>
            )}
          </div>

          <div className={styles.techList}>
            {stageProgress.techniques.map((item) => (
              <div key={item.exercise.id} className={styles.techItem}>
                <div className={styles.techHead}>
                  <span className={styles.techName}>{item.exercise.title}</span>
                  <span className={`${styles.techBpm} mono-tabular`}>
                    {item.bestBpm > 0 ? `${item.bestBpm}` : '—'} / {item.targetBpm} BPM
                  </span>
                </div>
                <ProgressBar
                  percent={item.percent}
                  tone={item.isGraduated ? 'success' : 'accent'}
                  label={`${item.exercise.title} graduation progress`}
                />
              </div>
            ))}
          </div>

          <div className={styles.cardFooter}>
            <Link to="/curriculum" className={styles.inlineLink}>
              View all 4 Mastery Stages &amp; Song Ladder →
            </Link>
          </div>
        </Card>

        <Card className={styles.sectionCard}>
          <div className={styles.cardHeader}>
            <div>
              <h2 className={styles.cardTitle}>Pinned Routines &amp; Active Song</h2>
              <p className={styles.cardSub}>One-tap launch for your custom workouts or active song.</p>
            </div>
            <Link to="/workouts" className={styles.inlineLink}>
              Builder →
            </Link>
          </div>

          {activeSong && (
            <div className={styles.activeSongBox}>
              <div>
                <Badge tone="info">Active Song · {data.activeSongPart === 'rhythm' ? 'Rhythm' : 'Solo'}</Badge>
                <div className={styles.songName}>{activeSong.title}</div>
                <div className={styles.songMeta}>
                  {activeSong.artist} · Target {activeSong.bpm} BPM
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                icon="play_arrow"
                onClick={() => navigate(`/session/song/${activeSong.id}/${data.activeSongPart}`)}
              >
                Practice
              </Button>
            </div>
          )}

          <div className={styles.pinnedList}>
            {pinnedWorkouts.map((workout) => (
              <div key={workout.id} className={styles.pinnedRow}>
                <div>
                  <div className={styles.pinnedName}>{workout.name}</div>
                  <div className={styles.pinnedMeta}>
                    {workout.blocks.length} exercises · {getWorkoutTotalMinutes(workout)} min
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="play_arrow"
                  onClick={() => navigate(`/session/${workout.id}`)}
                >
                  Run
                </Button>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
