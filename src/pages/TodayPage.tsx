import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getPracticeStreak, getWeeklyMinutes } from '../domain/progress';
import { formatLoggedDuration, getRoutinePlayStats, getWorkoutExactDurationMin } from '../domain/routineStats';
import {
  formatWidgetSummary,
  getWidgetBadgeLabel,
  resolveBlockWidget,
} from '../domain/routineWidgets';
import { resolveActiveTodayWorkout } from '../domain/todayWorkout';
import { usePractice } from '../state/store';
import { Badge, Button, Card } from '../components/ui/Primitives';
import styles from './TodayPage.module.css';

export default function TodayPage() {
  const { data, setActiveTodayWorkout } = usePractice();
  const navigate = useNavigate();

  const todayWorkout = useMemo(() => resolveActiveTodayWorkout(data), [data]);

  const exactMinutes = todayWorkout ? getWorkoutExactDurationMin(todayWorkout) : 0;
  const todayStats = useMemo(
    () => (todayWorkout ? getRoutinePlayStats(todayWorkout.id, data.sessions) : null),
    [todayWorkout, data.sessions],
  );
  const streak = useMemo(() => getPracticeStreak(data.sessions), [data.sessions]);
  const weeklyMin = useMemo(() => getWeeklyMinutes(data.sessions), [data.sessions]);

  const savedHistory = useMemo(
    () =>
      [...data.customWorkouts].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')),
    [data.customWorkouts],
  );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>Daily Focus &amp; Active Routine</span>
          <h1 className={styles.title}>Daily Practice</h1>
        </div>

        {todayWorkout && (
          <Button
            variant="secondary"
            size="md"
            icon="tune"
            onClick={() => navigate('/workouts?new=1')}
          >
            New Routine
          </Button>
        )}
      </header>

      <section className={styles.statsStrip} aria-label="Practice metrics">
        <div className={styles.statCell}>
          <span className={styles.statLabel}>Practice Streak</span>
          <span className={`${styles.statValue} mono-tabular`}>
            {streak} {streak === 1 ? 'day' : 'days'}
          </span>
        </div>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>Last 7 Days</span>
          <span className={`${styles.statValue} mono-tabular`}>{formatLoggedDuration(weeklyMin * 60)}</span>
        </div>
      </section>

      {todayWorkout ? (
        <Card className={styles.heroCard}>
          <div className={styles.heroTop}>
            <div>
              <div className={styles.badges}>
                <Badge tone="accent">Today Focus</Badge>
                <Badge tone="neutral">{exactMinutes} min</Badge>
                <Badge tone="neutral">
                  {todayWorkout.blocks.length}{' '}
                  {todayWorkout.blocks.length === 1 ? 'exercise' : 'exercises'}
                </Badge>
                <Badge tone="info">
                  Played {todayStats?.playCount ?? 0}{' '}
                  {(todayStats?.playCount ?? 0) === 1 ? 'time' : 'times'}
                </Badge>
              </div>
              <h2 className={styles.heroTitle}>{todayWorkout.name}</h2>
            </div>

            <div className={styles.heroActions}>
              <Button
                variant="primary"
                size="lg"
                icon="play_arrow"
                disabled={todayWorkout.blocks.length === 0}
                onClick={() => navigate(`/session/${todayWorkout.id}`)}
              >
                Start Session
              </Button>
              <Button
                variant="secondary"
                size="md"
                icon="tune"
                onClick={() => navigate(`/workouts?id=${encodeURIComponent(todayWorkout.id)}`)}
              >
                Edit in Builder
              </Button>
            </div>
          </div>

          <ol className={styles.blockList}>
            {todayWorkout.blocks.map((block, index) => {
              const widget = resolveBlockWidget(block);
              return (
                <li key={block.id} className={styles.blockRow}>
                  <span className={`${styles.stepIndex} mono-tabular`}>{index + 1}</span>
                  <div className={styles.blockInfo}>
                    <div className={styles.blockTitle}>{block.title}</div>
                    <div className={`${styles.blockMeta} mono-tabular`}>
                      {block.durationMin}m · {formatWidgetSummary(block)}
                    </div>
                  </div>
                  <Badge tone="accent">{getWidgetBadgeLabel(widget, block)}</Badge>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => navigate(`/session/${todayWorkout.id}?step=${index}`)}
                  >
                    Jump
                  </Button>
                </li>
              );
            })}
          </ol>
        </Card>
      ) : (
        <Card className={styles.heroCard}>
          <div className={styles.heroTop}>
            <div>
              <div className={styles.badges}>
                <Badge tone="accent">Get Started</Badge>
              </div>
              <h2 className={styles.heroTitle}>No practice routine selected for Today</h2>
              <p className={styles.subtitle}>
                Build a custom routine in the Builder using Talk to Build or by dragging CAGED, Galloping, Legato,
                Bending, and Song widgets into your session.
              </p>
            </div>

            <div className={styles.heroActions}>
              <Button
                variant="primary"
                size="lg"
                icon="add"
                onClick={() => navigate('/workouts?new=1')}
              >
                Create New Routine
              </Button>
            </div>
          </div>
        </Card>
      )}

      {savedHistory.length > 0 && (
        <Card className={styles.sectionCard}>
          <div className={styles.cardHeader}>
            <div>
              <h2 className={styles.cardTitle}>Routine History</h2>
              <p className={styles.cardSub}>
                Select any saved routine for Today, fine-tune its widgets in Builder, or inspect play history.
              </p>
            </div>
            <div className={styles.heroActions}>
              <Link to="/workouts" className={styles.inlineLink}>
                Open Builder →
              </Link>
              <Link to="/statistics" className={styles.inlineLink}>
                Statistics →
              </Link>
            </div>
          </div>

          <div className={styles.pinnedList}>
            {savedHistory.map((routine) => {
              const isActiveToday = todayWorkout?.id === routine.id;
              const stats = getRoutinePlayStats(routine.id, data.sessions);
              const mins = getWorkoutExactDurationMin(routine);
              return (
                <div key={routine.id} className={styles.pinnedRow}>
                  <div>
                    <div className={styles.pinnedName}>
                      {routine.name}{' '}
                      {isActiveToday && <Badge tone="success">Active Today</Badge>}
                      {routine.source === 'voice' && <Badge tone="info">Gemini</Badge>}
                    </div>
                    <div className={`${styles.pinnedMeta} mono-tabular`}>
                      {routine.blocks.length} {routine.blocks.length === 1 ? 'exercise' : 'exercises'} · {mins}{' '}
                      min · Played {stats.playCount} {stats.playCount === 1 ? 'time' : 'times'}
                    </div>
                  </div>
                  <div className={styles.heroActions}>
                    {!isActiveToday && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="today"
                        onClick={() => setActiveTodayWorkout(routine.id)}
                      >
                        Use Today
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="tune"
                      onClick={() => navigate(`/workouts?id=${encodeURIComponent(routine.id)}`)}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      icon="play_arrow"
                      disabled={routine.blocks.length === 0}
                      onClick={() => navigate(`/session/${routine.id}`)}
                    >
                      Run
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
