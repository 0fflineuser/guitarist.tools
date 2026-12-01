import type { ScaleHeatmapSnapshot } from '../../domain/scaleHeatmap';
import { Button } from '../ui/Primitives';
import styles from './ScaleHeatmapStats.module.css';

export interface ScaleHeatmapStatsProps {
  snapshot: ScaleHeatmapSnapshot;
  onReset: () => void;
}

/** Live note-frequency statistics and per-note density breakdown for Scale Heatmap mode. */
export function ScaleHeatmapStats({ snapshot, onReset }: ScaleHeatmapStatsProps) {
  return (
    <section className={styles.panel} aria-label="Scale heatmap note statistics">
      <div className={styles.kpiRow}>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Notes Played</span>
          <strong className={`${styles.kpiVal} mono-tabular`}>{snapshot.totalPlayed}</strong>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>In Scale</span>
          <strong className={`${styles.kpiVal} ${styles.kpiGood} mono-tabular`}>
            {snapshot.inScaleCount}{' '}
            <span className={styles.kpiSub}>
              ({snapshot.totalPlayed > 0 ? `${snapshot.inScaleAccuracyPct}%` : '—'})
            </span>
          </strong>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Outside Scale</span>
          <strong
            className={`${styles.kpiVal} ${snapshot.outsideScaleCount > 0 ? styles.kpiDanger : ''} mono-tabular`}
          >
            {snapshot.outsideScaleCount}
          </strong>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Scale Coverage</span>
          <strong className={`${styles.kpiVal} mono-tabular`}>
            {snapshot.scaleDegreesHit}/{snapshot.scaleDegreesTotal}
          </strong>
        </div>
        <div className={styles.resetCol}>
          <Button
            variant="ghost"
            size="sm"
            icon="replay"
            disabled={snapshot.totalPlayed === 0}
            onClick={onReset}
          >
            Reset Heatmap
          </Button>
        </div>
      </div>

      <div className={styles.noteGrid} role="list" aria-label="Played notes breakdown">
        {snapshot.pitchClassStats.map((stat) => {
          const heatClass = stat.inScale
            ? styles[`dotIn_${stat.heatLevel}`]
            : styles[`dotOut_${Math.max(1, stat.heatLevel)}`];
          return (
            <div
              key={stat.pitchClass}
              role="listitem"
              className={`${styles.noteCard} ${!stat.inScale ? styles.noteCardOutside : ''}`}
              title={`${stat.noteName} (${stat.interval}) — Played ${stat.count} ${stat.count === 1 ? 'time' : 'times'} (${stat.percent}%) · ${stat.inScale ? 'In scale' : 'Outside scale'}`}
            >
              <div className={styles.noteHead}>
                <span className={`${styles.heatDot} ${heatClass}`} aria-hidden="true" />
                <span className={`${styles.noteName} mono-tabular`}>{stat.noteName}</span>
                <span className={`${styles.noteInterval} mono-tabular`}>{stat.interval}</span>
                {!stat.inScale && <span className={styles.outsideTag}>Out</span>}
              </div>
              <div className={`${styles.noteCountRow} mono-tabular`}>
                <strong>{stat.count}×</strong>
                <span>{stat.percent}%</span>
              </div>
              <div className={styles.barTrack} aria-hidden="true">
                <div
                  className={`${styles.barFill} ${stat.inScale ? styles.barFillIn : styles.barFillOut}`}
                  style={{ inlineSize: `${stat.percent}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
