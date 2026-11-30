import type { HitJudgment, RhythmTimingStats } from '../../domain/rhythm';
import { Button, Card } from '../ui/Primitives';
import styles from './RhythmSyncMonitor.module.css';

interface TimingTelemetryCardProps {
  stats: RhythmTimingStats;
  lastJudgment: HitJudgment | null;
  onReset: () => void;
}

/** Displays Early/Late bias gauge, On-Grid %, Tight %, and streak telemetry. */
export function TimingTelemetryCard({ stats, lastJudgment, onReset }: TimingTelemetryCardProps) {
  const biasMarkerPct = 50 + Math.max(-46, Math.min(46, (stats.avgOffsetMs / 60) * 46));

  return (
    <Card className={styles.telemetryCard}>
      <div className={styles.telemetryHeader}>
        <div>
          <h3 className={styles.cardHeading}>Timing Telemetry</h3>
          <p className={styles.cardHint}>
            {lastJudgment
              ? `Last hit: ${lastJudgment.deltaMs > 0 ? '+' : ''}${lastJudgment.deltaMs}ms (${
                  lastJudgment.direction === 'on'
                    ? 'Locked in!'
                    : lastJudgment.direction === 'early'
                      ? 'Slightly early'
                      : 'Slightly late'
                })`
              : 'Enable mic and start the metronome to measure your gallop synchronization.'}
          </p>
        </div>
        <Button variant="ghost" size="sm" icon="restart_alt" onClick={onReset}>
          Reset Stats
        </Button>
      </div>

      <div className={styles.biasBarWrap}>
        <div className={styles.biasLabels}>
          <span>Early (Rushing)</span>
          <span className="mono-tabular">
            Avg: {stats.avgOffsetMs > 0 ? '+' : ''}
            {stats.avgOffsetMs} ms
          </span>
          <span>Late (Dragging)</span>
        </div>
        <div className={styles.biasTrack} aria-hidden="true">
          <div className={styles.biasCenter} />
          <div className={styles.biasNeedle} style={{ insetInlineStart: `${biasMarkerPct}%` }} />
        </div>
      </div>

      <div className={styles.metricsGrid}>
        <div className={styles.metricBox}>
          <span className={styles.metricLabel}>On-Grid</span>
          <span className={`${styles.metricVal} mono-tabular`}>{stats.onGridPercent}%</span>
        </div>
        <div className={styles.metricBox}>
          <span className={styles.metricLabel}>Tight (±25ms)</span>
          <span className={`${styles.metricVal} mono-tabular`}>{stats.tightPercent}%</span>
        </div>
        <div className={styles.metricBox}>
          <span className={styles.metricLabel}>Streak / Best</span>
          <span className={`${styles.metricVal} mono-tabular`}>
            {stats.currentStreak} / {stats.bestStreak}
          </span>
        </div>
        <div className={styles.metricBox}>
          <span className={styles.metricLabel}>Hits Graded</span>
          <span className={`${styles.metricVal} mono-tabular`}>{stats.totalHits}</span>
        </div>
      </div>
    </Card>
  );
}
