import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { formatStorageBytes } from '../../state/desktopStorage';
import {
  MAX_SYNC_COMPENSATION_MS,
  MIN_SYNC_COMPENSATION_MS,
} from '../../tracks/recordingSyncCalibration';
import {
  formatRecordingDuration,
  RECORDING_CHANNEL_OPTIONS,
  type RecordingChannelMode,
} from '../../tracks/recordingUtils';
import type { PlayAlongRecorderController } from '../../tracks/usePlayAlongRecorder';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from './VideoRecorderPanel.module.css';

interface VideoRecorderPanelProps {
  readonly isExpanded: boolean;
  readonly onToggleExpanded: () => void;
  readonly recorder: PlayAlongRecorderController;
  readonly disabled?: boolean;
}

type WebkitPipVideo = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
};

function canUseNativePip(videoEl: HTMLVideoElement | null): boolean {
  if (!videoEl) return false;
  if (
    typeof document !== 'undefined' &&
    document.pictureInPictureEnabled &&
    typeof videoEl.requestPictureInPicture === 'function'
  ) {
    return true;
  }
  const wk = videoEl as WebkitPipVideo;
  return (
    typeof wk.webkitSupportsPresentationMode === 'function' &&
    wk.webkitSupportsPresentationMode('picture-in-picture')
  );
}

export const VideoRecorderPanel = memo(function VideoRecorderPanel({
  isExpanded,
  onToggleExpanded,
  recorder,
  disabled = false,
}: VideoRecorderPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isFloatingPip, setIsFloatingPip] = useState(false);

  const cameraSelectId = useId();
  const audioSelectId = useId();
  const channelSelectId = useId();
  const guitarGainId = useId();
  const backingGainId = useId();
  const syncOffsetId = useId();

  const isRecording = recorder.status === 'recording';
  const isSaving = recorder.status === 'saving';
  const isBusy = isRecording || isSaving;
  const isReady = recorder.status === 'ready';
  const isCalibrating =
    recorder.calibration.phase === 'count-in' || recorder.calibration.phase === 'listening';

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    videoEl.srcObject = isExpanded ? recorder.previewStream : null;
    if (isExpanded && recorder.previewStream) {
      void videoEl.play().catch(() => {});
    }
    return () => {
      videoEl.srcObject = null;
    };
  }, [isExpanded, recorder.previewStream, isFloatingPip]);

  const handleToggleNativePip = useCallback(async () => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    try {
      if (document.pictureInPictureElement === videoEl) {
        await document.exitPictureInPicture();
        return;
      }
      if (
        document.pictureInPictureEnabled &&
        typeof videoEl.requestPictureInPicture === 'function'
      ) {
        await videoEl.requestPictureInPicture();
        return;
      }
      const wk = videoEl as WebkitPipVideo;
      if (
        typeof wk.webkitSupportsPresentationMode === 'function' &&
        wk.webkitSupportsPresentationMode('picture-in-picture') &&
        typeof wk.webkitSetPresentationMode === 'function'
      ) {
        wk.webkitSetPresentationMode(
          wk.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture',
        );
      }
    } catch {
      setIsFloatingPip(true);
    }
  }, []);

  const meterPercent = Math.min(100, Math.round(recorder.guitarLevel * 100));

  const renderVideoBox = (compactFloating: boolean) => (
    <div
      className={`${styles.previewFrame} ${isRecording ? styles.previewFrameRecording : ''}`}
    >
      <video
        ref={videoRef}
        className={`${styles.video} ${recorder.mirrorPreview ? styles.videoMirrored : ''}`}
        autoPlay
        muted
        playsInline
      />

      {!recorder.previewStream && (
        <div className={styles.previewPlaceholder}>
          <span
            className={`material-symbols-outlined ${styles.previewPlaceholderIcon}`}
            aria-hidden="true"
          >
            {recorder.status === 'error' ? 'videocam_off' : 'progress_activity'}
          </span>
          <span>
            {recorder.status === 'error'
              ? 'Camera unavailable'
              : 'Connecting camera & guitar input…'}
          </span>
        </div>
      )}

      <div className={styles.previewOverlayTop}>
        {isRecording ? (
          <span className={styles.recBadge} role="status" aria-live="polite">
            <span className={styles.recDot} aria-hidden="true" />
            <span>REC {formatRecordingDuration(recorder.elapsedSec)}</span>
          </span>
        ) : (
          <span className={styles.liveBadge}>LIVE PREVIEW</span>
        )}

        <div className={styles.overlayBtnGroup}>
          <button
            type="button"
            className={styles.overlayIconBtn}
            aria-pressed={recorder.mirrorPreview}
            title="Mirror live preview only (saved video stays unmirrored)"
            onClick={() => recorder.setMirrorPreview(!recorder.mirrorPreview)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              flip
            </span>
          </button>

          <button
            type="button"
            className={styles.overlayIconBtn}
            aria-pressed={compactFloating}
            title={compactFloating ? 'Dock video back under song' : 'Float as Picture-in-Picture'}
            onClick={() => setIsFloatingPip((prev) => !prev)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {compactFloating ? 'pip_exit' : 'picture_in_picture_alt'}
            </span>
          </button>

          {recorder.previewStream && (
            <button
              type="button"
              className={styles.overlayIconBtn}
              title="Open native OS Picture-in-Picture window"
              onClick={() => {
                if (canUseNativePip(videoRef.current)) {
                  void handleToggleNativePip();
                } else {
                  setIsFloatingPip((prev) => !prev);
                }
              }}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                open_in_new
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <Card className={`${styles.panel} ${isRecording ? styles.panelRecording : ''}`}>
        <div className={styles.expanderHeader}>
          <button
            type="button"
            className={styles.expanderToggle}
            aria-expanded={isExpanded}
            disabled={disabled || isBusy}
            onClick={() => {
              if (isExpanded) setIsFloatingPip(false);
              onToggleExpanded();
            }}
          >
            <span
              className={`material-symbols-outlined ${styles.expanderChevron}`}
              aria-hidden="true"
            >
              {isExpanded ? 'expand_less' : 'expand_more'}
            </span>
            <span className={`material-symbols-outlined ${styles.titleIcon}`} aria-hidden="true">
              videocam
            </span>
            <div className={styles.titleTextBlock}>
              <h2 className={styles.heading}>Record Video</h2>
              {isExpanded ? (
                <>
                  <Badge tone={isRecording ? 'danger' : isSaving ? 'info' : 'neutral'}>
                    {isRecording
                      ? `REC ${formatRecordingDuration(recorder.elapsedSec)}`
                      : isSaving
                        ? 'Saving…'
                        : recorder.status === 'initializing'
                          ? 'Connecting…'
                          : recorder.status === 'error'
                            ? 'Camera Error'
                            : 'Ready'}
                  </Badge>
                  {recorder.moviesDir && (
                    <span
                      className={styles.destinationHint}
                      title={`Automatically saves recordings to ${recorder.moviesDir}`}
                    >
                      Auto-saves to {recorder.moviesDir}
                    </span>
                  )}
                </>
              ) : (
                <span className={styles.collapsedSubtitle}>
                  Expand to record yourself playing with the active stems — auto-saves to Movies
                </span>
              )}
            </div>
          </button>

          {isExpanded && (
            <div className={styles.headerRight}>
              <Button
                variant={isFloatingPip ? 'primary' : 'secondary'}
                size="sm"
                icon={isFloatingPip ? 'pip_exit' : 'picture_in_picture_alt'}
                aria-pressed={isFloatingPip}
                onClick={() => setIsFloatingPip((prev) => !prev)}
              >
                {isFloatingPip ? 'Dock Video' : 'Picture-in-Picture'}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon="refresh"
                disabled={isBusy}
                title="Refresh connected cameras and audio interfaces"
                onClick={() => void recorder.refreshDevices()}
              >
                Refresh
              </Button>
            </div>
          )}
        </div>

        {isExpanded && (
          <>
            {recorder.error && (
              <div role="alert" className={styles.errorBanner}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  error
                </span>
                <span>{recorder.error}</span>
              </div>
            )}

            {isFloatingPip ? (
              <div className={styles.pipCollapsedStrip}>
                <span className={styles.toggleHintInline}>
                  Video is floating in Picture-in-Picture corner mode so you can watch yourself
                  while scrolling stems and tabs.
                </span>
                <Button
                  variant={isRecording ? 'danger' : 'primary'}
                  size="sm"
                  icon={
                    isSaving
                      ? 'progress_activity'
                      : isRecording
                        ? 'stop_circle'
                        : 'fiber_manual_record'
                  }
                  disabled={isSaving || isCalibrating || (!isReady && !isRecording)}
                  onClick={() => {
                    if (isRecording) {
                      void recorder.stopRecording();
                    } else {
                      void recorder.startRecording();
                    }
                  }}
                >
                  {isSaving
                    ? 'Saving…'
                    : isRecording
                      ? `Stop & Save (${formatRecordingDuration(recorder.elapsedSec)})`
                      : 'Start Recording'}
                </Button>
              </div>
            ) : (
              <div className={styles.bodyGrid}>
                <div className={styles.previewColumn}>
                  {renderVideoBox(false)}
                  <div className={styles.meterRow} aria-label="Live guitar audio input level">
                    <span className={styles.meterLabel}>GUITAR IN</span>
                    <div className={styles.meterTrack}>
                      <div
                        className={styles.meterFill}
                        style={{ inlineSize: `${meterPercent}%` }}
                      />
                    </div>
                    <span className={styles.meterPct}>{meterPercent}%</span>
                  </div>
                </div>

                <div className={styles.controlsColumn}>
                  <Button
                    variant={isRecording ? 'danger' : 'primary'}
                    size="md"
                    icon={
                      isSaving
                        ? 'progress_activity'
                        : isRecording
                          ? 'stop_circle'
                          : 'fiber_manual_record'
                    }
                    disabled={isSaving || isCalibrating || (!isReady && !isRecording)}
                    className={styles.recordActionBtn}
                    onClick={() => {
                      if (isRecording) {
                        void recorder.stopRecording();
                      } else {
                        void recorder.startRecording();
                      }
                    }}
                  >
                    {isSaving
                      ? 'Saving Video…'
                      : isRecording
                        ? `Stop & Save (${formatRecordingDuration(recorder.elapsedSec)})`
                        : 'Start Recording'}
                  </Button>

                  <div className={styles.fieldGroup}>
                    <label htmlFor={cameraSelectId} className={styles.fieldLabel}>
                      Camera
                    </label>
                    <select
                      id={cameraSelectId}
                      className={styles.select}
                      value={recorder.selectedCameraId}
                      disabled={isBusy || isCalibrating || recorder.cameras.length === 0}
                      onChange={(e) => recorder.setSelectedCameraId(e.target.value)}
                    >
                      {recorder.cameras.length === 0 ? (
                        <option value="">Detecting cameras…</option>
                      ) : (
                        recorder.cameras.map((cam) => (
                          <option key={cam.deviceId} value={cam.deviceId}>
                            {cam.label}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className={styles.fieldGroup}>
                    <div className={styles.fieldLabelRow}>
                      <label htmlFor={audioSelectId} className={styles.fieldLabel}>
                        Guitar Audio Input
                      </label>
                      <span className={styles.fieldValue}>{recorder.detectedChannels}ch raw</span>
                    </div>
                    <select
                      id={audioSelectId}
                      className={styles.select}
                      value={recorder.selectedAudioId}
                      disabled={isBusy || isCalibrating || recorder.audioInputs.length === 0}
                      onChange={(e) => recorder.setSelectedAudioId(e.target.value)}
                    >
                      {recorder.audioInputs.length === 0 ? (
                        <option value="">Detecting inputs…</option>
                      ) : (
                        recorder.audioInputs.map((dev) => (
                          <option key={dev.deviceId} value={dev.deviceId}>
                            {dev.label}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className={styles.fieldGroup}>
                    <label htmlFor={channelSelectId} className={styles.fieldLabel}>
                      Input Channels
                    </label>
                    <select
                      id={channelSelectId}
                      className={styles.select}
                      value={recorder.channelMode}
                      disabled={isSaving}
                      onChange={(e) =>
                        recorder.setChannelMode(e.target.value as RecordingChannelMode)
                      }
                    >
                      {RECORDING_CHANNEL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={styles.slidersGrid}>
                    <div className={styles.fieldGroup}>
                      <div className={styles.fieldLabelRow}>
                        <label htmlFor={guitarGainId} className={styles.fieldLabel}>
                          Recorded Guitar
                        </label>
                        <span className={styles.fieldValue}>
                          {Math.round(recorder.guitarGain * 100)}%
                        </span>
                      </div>
                      <input
                        id={guitarGainId}
                        type="range"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={recorder.guitarGain}
                        className={styles.slider}
                        onChange={(e) => recorder.setGuitarGain(Number(e.target.value))}
                      />
                    </div>

                    <div className={styles.fieldGroup}>
                      <div className={styles.fieldLabelRow}>
                        <label htmlFor={backingGainId} className={styles.fieldLabel}>
                          Recorded Track
                        </label>
                        <span className={styles.fieldValue}>
                          {Math.round(recorder.backingGain * 100)}%
                        </span>
                      </div>
                      <input
                        id={backingGainId}
                        type="range"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={recorder.backingGain}
                        className={styles.slider}
                        onChange={(e) => recorder.setBackingGain(Number(e.target.value))}
                      />
                    </div>
                  </div>

                  <div className={styles.syncBox}>
                    <div className={styles.syncHeaderRow}>
                      <label htmlFor={syncOffsetId} className={styles.fieldLabel}>
                        Guitar Audio Sync: <strong>{recorder.syncCompensationMs} ms</strong>
                      </label>
                      <Button
                        variant={isCalibrating ? 'danger' : 'secondary'}
                        size="sm"
                        icon={isCalibrating ? 'close' : 'tune'}
                        disabled={isBusy || (!isReady && !isCalibrating)}
                        onClick={() => {
                          if (isCalibrating) {
                            recorder.cancelSyncCalibration();
                          } else {
                            void recorder.runSyncCalibration();
                          }
                        }}
                      >
                        {isCalibrating ? 'Cancel' : 'Auto-Calibrate (4 beats)'}
                      </Button>
                    </div>
                    <input
                      id={syncOffsetId}
                      type="range"
                      min={MIN_SYNC_COMPENSATION_MS}
                      max={MAX_SYNC_COMPENSATION_MS}
                      step={5}
                      value={recorder.syncCompensationMs}
                      disabled={isCalibrating}
                      className={styles.slider}
                      onChange={(e) => recorder.setSyncCompensationMs(Number(e.target.value))}
                    />
                    <span className={styles.syncHint}>
                      Compensates headphone + interface capture delay in the recorded video
                      (increase if your guitar sounds late; your live headphones stay zero-delay).
                    </span>
                    {recorder.calibration.message && (
                      <div
                        role="status"
                        aria-live="polite"
                        className={[
                          styles.calibrationStatus,
                          recorder.calibration.phase === 'done' ? styles.calibrationDone : '',
                          recorder.calibration.phase === 'failed' ? styles.calibrationFailed : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        {recorder.calibration.message}
                      </div>
                    )}
                  </div>

                  <div className={styles.togglesList}>
                    <label className={styles.toggleRow}>
                      <input
                        type="checkbox"
                        className={styles.toggleCheckbox}
                        checked={recorder.syncWithPlayback}
                        onChange={(e) => recorder.setSyncWithPlayback(e.target.checked)}
                      />
                      <span>Sync with Track Playback</span>
                    </label>

                    <label
                      className={styles.toggleRow}
                      title="Keep off if your amp modeler (e.g. AM4) already feeds your headphones"
                    >
                      <input
                        type="checkbox"
                        className={styles.toggleCheckbox}
                        checked={recorder.monitorGuitar}
                        onChange={(e) => recorder.setMonitorGuitar(e.target.checked)}
                      />
                      <span>Monitor Guitar in Headphones</span>
                      <span className={styles.toggleHintInline}>(off for AM4)</span>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {recorder.lastSaved && (
              <div role="status" aria-live="polite" className={styles.savedBanner}>
                <div className={styles.savedInfo}>
                  <span
                    className={`material-symbols-outlined ${styles.savedIcon}`}
                    aria-hidden="true"
                  >
                    check_circle
                  </span>
                  <div className={styles.savedText}>
                    <span className={styles.savedFileName}>{recorder.lastSaved.fileName}</span>
                    <span className={styles.savedMeta}>
                      {formatStorageBytes(recorder.lastSaved.bytesWritten)} ·{' '}
                      {recorder.lastSaved.savedToMovies
                        ? `Saved to ${recorder.lastSaved.path}`
                        : 'Downloaded via browser'}
                    </span>
                  </div>
                </div>

                {recorder.lastSaved.savedToMovies && (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="folder_open"
                    onClick={() => void recorder.revealLastSaved()}
                  >
                    Show in Finder
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </Card>

      {isExpanded && isFloatingPip && (
        <aside
          className={`${styles.pipFloating} ${isRecording ? styles.pipFloatingRecording : ''}`}
          aria-label="Picture-in-Picture camera preview"
        >
          {renderVideoBox(true)}
          <div className={styles.pipFooter}>
            <div className={styles.pipMeterCompact} aria-label="Guitar input level">
              <div className={styles.meterFill} style={{ inlineSize: `${meterPercent}%` }} />
            </div>
            <Button
              variant={isRecording ? 'danger' : 'primary'}
              size="sm"
              icon={isRecording ? 'stop' : 'fiber_manual_record'}
              disabled={isSaving || isCalibrating || (!isReady && !isRecording)}
              onClick={() => {
                if (isRecording) {
                  void recorder.stopRecording();
                } else {
                  void recorder.startRecording();
                }
              }}
            >
              {isRecording ? 'Stop' : 'Rec'}
            </Button>
          </div>
        </aside>
      )}
    </>
  );
});
