import type { TrackJobRecord } from '../../tracks/types';
import { Button, Card } from '../ui/Primitives';
import styles from '../../pages/TrackExtractionPage.module.css';

interface TrackLibrarySidebarProps {
  readonly jobs: readonly TrackJobRecord[];
  readonly selectedJobId: string | null;
  readonly onNewSong: () => void;
  readonly onSelectJob: (jobId: string) => void;
  readonly onRequestDeleteJob: (job: TrackJobRecord) => void;
}

export function TrackLibrarySidebar({
  jobs,
  selectedJobId,
  onNewSong,
  onSelectJob,
  onRequestDeleteJob,
}: TrackLibrarySidebarProps) {
  return (
    <Card className={styles.libraryCard}>
      <div className={styles.libraryHeader}>
        <span className={styles.libraryHeading}>Extracted Tracks ({jobs.length})</span>
        <Button variant="secondary" size="sm" icon="add" onClick={onNewSong}>
          New
        </Button>
      </div>

      {jobs.length === 0 ? (
        <p className={styles.libraryEmpty}>
          Separated songs appear here for instant multi-track mixing and solo/mute practice.
        </p>
      ) : (
        <ul className={styles.jobList} role="list">
          {jobs.map((job) => {
            const isSelected = job.id === selectedJobId;
            const dotClass =
              job.status === 'completed'
                ? styles.statusDot
                : job.status === 'failed'
                  ? `${styles.statusDot} ${styles.statusDotErr}`
                  : `${styles.statusDot} ${styles.statusDotLive}`;
            return (
              <li
                key={job.id}
                className={`${styles.jobItem} ${isSelected ? styles.jobItemActive : ''}`}
              >
                <button
                  type="button"
                  className={styles.jobSelectBtn}
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => onSelectJob(job.id)}
                >
                  <span className={dotClass} aria-hidden="true" />
                  <span className={styles.jobText}>
                    <span className={styles.jobName}>{job.original_filename}</span>
                    <span className={`${styles.jobMeta} mono-tabular`}>
                      {job.status === 'completed'
                        ? `${job.stems.length} stems · ${job.output_format.toUpperCase()}`
                        : job.status === 'failed'
                          ? 'Failed'
                          : `${job.progress}%`}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  className={styles.jobDeleteBtn}
                  aria-label={`Delete ${job.original_filename}`}
                  onClick={() => onRequestDeleteJob(job)}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    close
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
