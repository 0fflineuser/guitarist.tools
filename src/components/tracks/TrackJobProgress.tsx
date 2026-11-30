import { useId } from 'react';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { JobStatus, TrackJobRecord } from '../../tracks/types';
import { Badge, Button, Card } from '../ui/Primitives';
import { TrackArtwork } from './TrackArtwork';
import styles from '../../pages/TrackExtractionPage.module.css';

interface TrackJobProgressProps {
  readonly apiBaseUrl: string | null;
  readonly job: TrackJobRecord;
  readonly onReset: () => void;
  readonly onBackToLibrary?: () => void;
  readonly onEditMetadata?: (job: TrackJobRecord) => void;
}

const PIPELINE_STEPS: readonly { readonly status: JobStatus; readonly label: string }[] = [
  { status: 'extracting_audio', label: 'Extract & Normalize Audio (44.1 kHz Stereo WAV)' },
  { status: 'separating_vocals', label: 'Stage 1 — Vocal & Instrumental Isolation' },
  { status: 'separating_instruments', label: 'Stage 2 — HT-Demucs 6-Stem Instrument Separation' },
  { status: 'splitting_guitar', label: 'Stage 3 — Lead & Rhythm Guitar Sub-Split' },
  { status: 'encoding_stems', label: 'Encode Stems to Desktop Storage' },
  { status: 'analyzing_beats', label: 'Stage 4 — AI Beat & Tempo Map Detection (Beat This! final0)' },
];

const STATUS_RANK: Record<JobStatus, number> = {
  queued: 0,
  extracting_audio: 1,
  separating_vocals: 2,
  separating_instruments: 3,
  splitting_guitar: 4,
  encoding_stems: 5,
  analyzing_beats: 6,
  completed: 7,
  failed: -1,
};

function modeLabel(mode: TrackJobRecord['mode']): string {
  if (mode === 'ultra_roformer') return 'BS-RoFormer + HT-Demucs 6-Stem';
  if (mode === 'ensemble') return 'MDX-Net HQ4 + HT-Demucs 6-Stem';
  return 'Fast HT-Demucs 6-Stem';
}

export function TrackJobProgress({
  apiBaseUrl,
  job,
  onReset,
  onBackToLibrary,
  onEditMetadata,
}: TrackJobProgressProps) {
  const progressId = useId();
  const isFailed = job.status === 'failed';
  const visibleSteps = PIPELINE_STEPS.filter((step) => {
    if (step.status === 'separating_vocals' && job.mode === 'fast_6stem') return false;
    if (step.status === 'splitting_guitar' && !job.split_guitar) return false;
    return true;
  });
  const currentRank = STATUS_RANK[job.status];
  const isIndeterminate = job.status === 'queued' && job.progress === 0;
  const displayMeta = getTrackDisplayMetadata(job);
  const artistAlbumLine = [displayMeta.artist, displayMeta.album].filter(Boolean).join(' · ');

  return (
    <>
      <div className={styles.mixerHeader}>
        <div className={styles.mixerHero}>
          {onBackToLibrary && (
            <Button variant="secondary" size="sm" icon="arrow_back" onClick={onBackToLibrary}>
              Back to Tracks
            </Button>
          )}
          <TrackArtwork
            apiBaseUrl={apiBaseUrl}
            jobId={job.id}
            hasArtwork={job.has_artwork}
            size="lg"
          />
          <div>
            <h2 className={styles.mixerTitle}>{displayMeta.title}</h2>
            {artistAlbumLine && <p className={styles.mixerArtist}>{artistAlbumLine}</p>}
            <div className={styles.mixerMeta}>
              <Badge tone="accent">{modeLabel(job.mode)}</Badge>
              <Badge tone="neutral">{job.output_format.toUpperCase()}</Badge>
            </div>
          </div>
        </div>

        {onEditMetadata && (
          <div className={styles.headerActions}>
            <Button variant="secondary" size="sm" icon="edit" onClick={() => onEditMetadata(job)}>
              Edit Metadata
            </Button>
          </div>
        )}
      </div>

      <Card>
        {isFailed ? (
          <div role="alert" className={styles.errorBox}>
            <span className="material-symbols-outlined" aria-hidden="true">
              error
            </span>
            <div style={{ flex: 1 }}>
              <strong>Separation failed: </strong>
              <span>{job.error_message ?? 'An unexpected error occurred.'}</span>
            </div>
            <Button variant="secondary" size="sm" onClick={onReset}>
              Try Another File
            </Button>
          </div>
        ) : (
          <div className={styles.statusPanel}>
            <div className={styles.statusTop}>
              <label htmlFor={progressId} className={styles.statusLeft} role="status" aria-live="polite">
                <span className={`${styles.statusDot} ${styles.statusDotLive}`} aria-hidden="true" />
                <span>{job.stage_message}</span>
              </label>
              <span className="mono-tabular" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                {job.progress}%
              </span>
            </div>

            <progress
              id={progressId}
              className={styles.nativeProgress}
              max={100}
              value={isIndeterminate ? undefined : job.progress}
            />

            <ol className={styles.stageList}>
              {visibleSteps.map((step) => {
                const stepRank = STATUS_RANK[step.status];
                const isDone = currentRank > stepRank;
                const isActive = currentRank === stepRank;
                return (
                  <li
                    key={step.status}
                    className={`${styles.stageItem} ${isDone ? styles.stageDone : ''} ${
                      isActive ? styles.stageActive : ''
                    }`}
                  >
                    <span
                      className={`material-symbols-outlined ${isActive ? styles.spin : ''}`}
                      aria-hidden="true"
                    >
                      {isDone
                        ? 'check_circle'
                        : isActive
                          ? 'progress_activity'
                          : 'radio_button_unchecked'}
                    </span>
                    <span>{step.label}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </Card>
    </>
  );
}
