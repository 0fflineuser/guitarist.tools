import type { CSSProperties } from 'react';
import { revealDesktopDataDir } from '../../state/desktopStorage';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import { downloadAllStemsUrl } from '../../tracks/tracksApi';
import type { GuitarMixMode, TrackJobRecord } from '../../tracks/types';
import { useMultiTrackAudio } from '../../tracks/useMultiTrackAudio';
import { Badge, Button, Card, SegmentedControl } from '../ui/Primitives';
import { StemTrackRow } from './StemTrackRow';
import styles from '../../pages/TrackExtractionPage.module.css';

interface StemMixerProps {
  readonly apiBaseUrl: string;
  readonly job: TrackJobRecord;
}

function pipelineBadge(mode: TrackJobRecord['mode']): string {
  if (mode === 'ultra_roformer') return 'BS-RoFormer + HT-Demucs 6s';
  if (mode === 'ensemble') return 'MDX-Net HQ4 + HT-Demucs 6s';
  return 'HT-Demucs 6s';
}

export function StemMixer({ apiBaseUrl, job }: StemMixerProps) {
  const audio = useMultiTrackAudio(apiBaseUrl, job.id, job.stems);
  const progressRatio = audio.duration > 0 ? audio.currentTime / audio.duration : 0;
  const hasAnySolo = job.stems.some((stem) => audio.mixState[stem.id]?.isSolo);

  const visibleStems = job.stems.filter((stem) => {
    if (!audio.hasSplitGuitar) return true;
    if (audio.guitarMode === 'split') return stem.id !== 'guitar';
    return !stem.is_sub_stem;
  });

  const seekMax = audio.duration > 0 ? audio.duration : 100;
  const seekVars = {
    '--attr-min': 0,
    '--attr-max': seekMax,
    '--control-value': audio.currentTime,
  } as CSSProperties;

  return (
    <>
      <div className={styles.mixerHeader}>
        <div>
          <h2 className={styles.mixerTitle}>{job.original_filename}</h2>
          <div className={styles.mixerMeta}>
            <Badge tone="accent">{pipelineBadge(job.mode)}</Badge>
            <Badge tone="neutral">{job.stems.length} tracks</Badge>
            <Badge tone="neutral">{job.output_format.toUpperCase()}</Badge>
            {audio.duration > 0 && <Badge tone="neutral">{formatTrackTime(audio.duration)}</Badge>}
          </div>
        </div>

        <div className={styles.headerActions}>
          <Button
            variant="secondary"
            size="sm"
            icon="folder_open"
            onClick={() => void revealDesktopDataDir(job.id)}
          >
            Open Stems Folder
          </Button>
          <a href={downloadAllStemsUrl(apiBaseUrl, job.id)} download className={styles.releaseLink}>
            <span className="material-symbols-outlined" aria-hidden="true">
              download
            </span>
            <span>Export .zip</span>
          </a>
        </div>
      </div>

      {audio.loadError && (
        <div role="alert" className={styles.errorBox}>
          <span className="material-symbols-outlined" aria-hidden="true">
            error
          </span>
          <span>{audio.loadError}</span>
        </div>
      )}

      <Card className={styles.controlsCard}>
        <div className={styles.transportBtns}>
          <Button
            variant="primary"
            size="sm"
            icon={audio.isLoading ? 'progress_activity' : audio.isPlaying ? 'pause' : 'play_arrow'}
            disabled={audio.isLoading || Boolean(audio.loadError)}
            onClick={audio.togglePlay}
            aria-label={audio.isPlaying ? 'Pause all stems' : 'Play all stems'}
          >
            {audio.isLoading ? 'Decoding…' : audio.isPlaying ? 'Pause' : 'Play'}
          </Button>

          <Button
            variant="secondary"
            size="sm"
            icon="replay"
            disabled={audio.isLoading}
            onClick={() => audio.seek(0)}
            aria-label="Restart from beginning"
          />
        </div>

        <div className={styles.timelineGroup}>
          <span className={`${styles.timecode} mono-tabular`}>
            {formatTrackTime(audio.currentTime)}
          </span>
          <label htmlFor={`master-seek-${job.id}`} className="sr-only">
            Playback position
          </label>
          <input
            id={`master-seek-${job.id}`}
            type="range"
            className={styles.studioSlider}
            style={seekVars}
            min={0}
            max={seekMax}
            step={0.05}
            value={audio.currentTime}
            aria-valuetext={`${formatTrackTime(audio.currentTime)} of ${formatTrackTime(audio.duration)}`}
            disabled={audio.isLoading}
            onChange={(event) => audio.seek(Number(event.target.value))}
          />
          <span className={`${styles.timecode} mono-tabular`}>
            {formatTrackTime(audio.duration)}
          </span>
        </div>

        {audio.hasSplitGuitar && (
          <SegmentedControl<GuitarMixMode>
            ariaLabel="Guitar track mode"
            value={audio.guitarMode}
            onChange={audio.setGuitarMode}
            options={[
              { value: 'split', label: 'Lead & Rhythm' },
              { value: 'combined', label: 'Full Guitar' },
            ]}
          />
        )}
      </Card>

      <Card className={styles.stemRack}>
        <ul className={styles.stemList} role="list" aria-label="Separated audio tracks">
          {visibleStems.map((stem) => {
            const state = audio.mixState[stem.id] ?? { volume: 1, isMuted: false, isSolo: false };
            const isDimmed = state.isMuted || (hasAnySolo && !state.isSolo);
            return (
              <StemTrackRow
                key={stem.id}
                apiBaseUrl={apiBaseUrl}
                jobId={job.id}
                stem={stem}
                peaks={audio.waveforms[stem.id]}
                mixState={state}
                isDimmed={isDimmed}
                progressRatio={progressRatio}
                onVolumeChange={(vol) => audio.setVolume(stem.id, vol)}
                onToggleMute={() => audio.toggleMute(stem.id)}
                onToggleSolo={() => audio.toggleSolo(stem.id)}
                onSeekRatio={(ratio) => audio.seek(ratio * audio.duration)}
              />
            );
          })}
        </ul>
      </Card>
    </>
  );
}
