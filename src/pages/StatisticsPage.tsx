import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { EXERCISES } from '../data/exercises';
import {
  getExerciseStats,
  getPracticeStreak,
  getWeeklyMinutes,
} from '../domain/progress';
import {
  buildAllRoutineStats,
  formatLoggedDuration,
  getTotalPracticeSeconds,
} from '../domain/routineStats';
import { usePractice } from '../state/store';
import { BpmSparkline } from '../components/ui/BpmSparkline';
import { Badge, Button, Card } from '../components/ui/Primitives';
import styles from './StatisticsPage.module.css';

export default function StatisticsPage() {
  const { data, setActiveTodayWorkout } = usePractice();
  const navigate = useNavigate();

  const streak = useMemo(() => getPracticeStreak(data.sessions), [data.sessions]);
  const weeklyMin = useMemo(() => getWeeklyMinutes(data.sessions), [data.sessions]);
  const totalSec = useMemo(() => getTotalPracticeSeconds(data.sessions), [data.sessions]);
  const routineStats = useMemo(
    () => buildAllRoutineStats(data.customWorkouts, data.sessions),
    [data.customWorkouts, data.sessions],
  );

  const customIds = useMemo(
    () => new Set(data.customWorkouts.map((w) => w.id)),
    [data.customWorkouts],
  );

  const loggedExercises = useMemo(
    () =>
      EXERCISES.map((ex) => ({ ex, stats: getExerciseStats(ex.id, data.bpmLogs) })).filter(
        (row) => row.stats.logCount > 0,
      ),
    [data.bpmLogs],
  );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>Practice Analytics &amp; Routine History</span>
          <h1 className={styles.title}>Statistics</h1>
          <p className={styles.subtitle}>
            Track exact routine durations, play counts across every routine you&apos;ve created, and tempo personal
            bests.
          </p>
        </div>
        <Button variant="secondary" icon="tune" onClick={() => navigate('/workouts')}>
          Open Builder
        </Button>
      </header>

      <section className={styles.statsStrip} aria-label="Overall practice statistics">
        <div className={styles.statCell}>
          <span className={styles.statLabel}>Practice Streak</span>
          <span className={`${styles.statValue} mono-tabular`}>
            {streak} {streak === 1 ? 'day' : 'days'}
          </span>
          <span className={styles.statHint}>Consecutive practice days</span>
        </div>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>Last 7 Days</span>
          <span className={`${styles.statValue} mono-tabular`}>
            {formatLoggedDuration(weeklyMin * 60)}
          </span>
          <span className={styles.statHint}>Rolling 7-day window</span>
        </div>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>Sessions Completed</span>
          <span className={`${styles.statValue} mono-tabular`}>{data.sessions.length}</span>
          <span className={styles.statHint}>All-time logged runs</span>
        </div>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>Total Practice Time</span>
          <span className={`${styles.statValue} mono-tabular`}>{formatLoggedDuration(totalSec)}</span>
          <span className={styles.statHint}>
            {routineStats.length} tracked {routineStats.length === 1 ? 'routine' : 'routines'}
          </span>
        </div>
      </section>

      <Card className={styles.section}>
        <div>
          <h2 className={styles.sectionTitle}>Routine Play History ({routineStats.length})</h2>
          <p className={styles.sectionSub}>
            Exact duration, number of plays, and cumulative logged time for every routine.
          </p>
        </div>

        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Routine</th>
                <th scope="col">Exact Duration</th>
                <th scope="col">Times Played</th>
                <th scope="col">Total Logged</th>
                <th scope="col">Last Played</th>
                <th scope="col" style={{ textAlign: 'end' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {routineStats.map((row) => {
                const exists = customIds.has(row.workoutId);
                const isToday = data.activeTodayWorkoutId === row.workoutId;
                return (
                  <tr key={row.workoutId}>
                    <td>
                      <div className={styles.routineNameCell}>
                        <span>{row.workoutName}</span>
                        {isToday && <Badge tone="success">Active Today</Badge>}
                        {row.source === 'voice' && <Badge tone="info">Gemini</Badge>}
                        {row.source === 'archived' && <Badge tone="neutral">Archived</Badge>}
                      </div>
                    </td>
                    <td className="mono-tabular">
                      {row.exactDurationMin} min ({row.blockCount}{' '}
                      {row.blockCount === 1 ? 'exercise' : 'exercises'})
                    </td>
                    <td className="mono-tabular">
                      {row.playCount} {row.playCount === 1 ? 'play' : 'plays'}
                    </td>
                    <td className="mono-tabular">
                      {row.totalLoggedSec > 0 ? formatLoggedDuration(row.totalLoggedSec) : '—'}
                    </td>
                    <td className="mono-tabular">
                      {row.lastPlayedIso ? new Date(row.lastPlayedIso).toLocaleDateString() : 'Never'}
                    </td>
                    <td>
                      {exists && (
                        <div className={styles.actionsCell}>
                          {!isToday && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => setActiveTodayWorkout(row.workoutId)}
                            >
                              Use Today
                            </Button>
                          )}
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              navigate(`/workouts?id=${encodeURIComponent(row.workoutId)}`)
                            }
                          >
                            Edit
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            icon="play_arrow"
                            onClick={() => navigate(`/session/${row.workoutId}`)}
                          >
                            Run
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className={styles.section}>
        <h2 className={styles.sectionTitle}>BPM Personal Bests</h2>
        {loggedExercises.length === 0 ? (
          <p className={styles.sectionSub}>
            Log your clean BPM inside any practice session to track tempo progression over time.
          </p>
        ) : (
          <ul className={styles.list}>
            {loggedExercises.map(({ ex, stats }) => (
              <li key={ex.id} className={styles.listRow}>
                <div>
                  <div className={styles.rowTitle}>{ex.title}</div>
                  <div className={`${styles.rowMeta} mono-tabular`}>
                    PB {stats.bestBpm} BPM · Latest {stats.latestBpm} BPM · {stats.logCount}{' '}
                    {stats.logCount === 1 ? 'log' : 'logs'}
                  </div>
                </div>
                <BpmSparkline entries={stats.history} targetBpm={ex.graduationBpm} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className={styles.section}>
        <h2 className={styles.sectionTitle}>Recent Sessions ({data.sessions.length})</h2>
        {data.sessions.length === 0 ? (
          <p className={styles.sectionSub}>
            Finish your first practice session to start logging routine play counts and practice minutes.
          </p>
        ) : (
          <ul className={styles.list}>
            {data.sessions.slice(0, 20).map((session) => (
              <li key={session.id} className={styles.listRow}>
                <div>
                  <div className={styles.rowTitle}>{session.workoutName}</div>
                  <div className={`${styles.rowMeta} mono-tabular`}>
                    {new Date(session.dateIso).toLocaleDateString()} ·{' '}
                    {Math.max(1, Math.round(session.durationSec / 60))} min logged
                  </div>
                </div>
                <Badge tone="success">
                  {session.completedBlockIds.length}{' '}
                  {session.completedBlockIds.length === 1 ? 'exercise' : 'exercises'}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
