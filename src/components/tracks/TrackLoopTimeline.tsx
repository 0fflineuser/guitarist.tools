import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import type { EffectiveBeat } from '../../tracks/beatMapMath';
import {
  chooseRulerTickIntervalSec,
  TIMELINE_ZOOM_PRESETS,
  type TimelineViewportWindow,
} from '../../tracks/timelineViewportMath';
import type { CountInLiveState } from '../../tracks/trackCountInMath';
import {
  formatLoopBarRange,
  MIN_TRACK_LOOP_SEC,
  normalizeTrackLoopRange,
  type TrackLoopRange,
} from '../../tracks/trackLoopMath';
import { Badge, Button } from '../ui/Primitives';
import styles from './TrackLoopTimeline.module.css';

export interface TrackLoopTimelineProps {
  readonly currentTime: number;
  readonly duration: number;
  readonly disabled: boolean;
  readonly countInState: CountInLiveState | null;
  readonly masterPeaks: Float32Array | undefined;
  readonly loopEnabled: boolean;
  readonly loopRange: TrackLoopRange | null;
  readonly snapToBars: boolean;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly downbeatRatios?: readonly number[];
  readonly zoom: number;
  readonly viewWindow: TimelineViewportWindow;
  readonly followPlayhead: boolean;
  readonly scrollViewportRef: React.RefObject<HTMLDivElement | null>;
  readonly onZoomChange: (nextZoom: number, anchorPx?: number) => void;
  readonly onStepZoom: (direction: 'in' | 'out') => void;
  readonly onZoomToLoop: () => void;
  readonly onToggleFollowPlayhead: () => void;
  readonly onJumpToRatio: (centerRatio: number) => void;
  readonly onViewportScroll: () => void;
  readonly onViewportResize: () => void;
  readonly onSeek: (timeSeconds: number) => void;
  readonly onDraftLoopChange: (draft: TrackLoopRange | null) => void;
  readonly onCommitLoopRange: (range: TrackLoopRange) => void;
}

export interface SongLoopBarProps {
  readonly loopRange: TrackLoopRange | null;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly isPlaying: boolean;
  readonly loopPass: number;
  readonly snapToBars: boolean;
  readonly onToggleSnapToBars: () => void;
  readonly onSetLoopStart: () => void;
  readonly onSetLoopEnd: () => void;
  readonly onZoomToLoop: () => void;
  readonly onClearLoopRange: () => void;
}

type DragMode = 'sweep' | 'start' | 'end';

const DRAG_THRESHOLD_PX = 6;
const RULER_HEIGHT_PX = 22;

function drawOverviewMinimap(
  canvas: HTMLCanvasElement,
  peaks: Float32Array | undefined,
  progressRatio: number,
  loopRatios: readonly [number, number] | null,
  viewWindow: TimelineViewportWindow,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = canvas.clientWidth || 600;
  const height = canvas.clientHeight || 26;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const source = peaks ?? new Float32Array(180).fill(0.16);
  const bars = Math.max(60, Math.floor(width / 2.5));
  const slot = width / bars;
  const midY = height / 2;

  for (let i = 0; i < bars; i++) {
    const idx0 = Math.floor((i / bars) * source.length);
    const idx1 = Math.max(idx0 + 1, Math.ceil(((i + 1) / bars) * source.length));
    let peak = 0;
    for (let k = idx0; k < idx1; k++) {
      const v = source[k] ?? 0;
      if (v > peak) peak = v;
    }
    const barH = Math.max(2, peak * (height - 6));
    const ratio = i / bars;
    const inView = ratio >= viewWindow.startRatio && ratio <= viewWindow.endRatio;
    ctx.fillStyle = inView ? '#a5adff' : '#71717a';
    ctx.globalAlpha = inView ? 0.85 : 0.35;
    ctx.fillRect(i * slot, midY - barH / 2, Math.max(1, slot - 0.8), barH);
  }

  if (loopRatios) {
    const [s, e] = loopRatios;
    ctx.fillStyle = '#7a85ff';
    ctx.globalAlpha = 0.28;
    ctx.fillRect(s * width, 0, Math.max(2, (e - s) * width), height);
  }

  // Highlight active zoomed viewport window
  const vx = viewWindow.startRatio * width;
  const vw = Math.max(14, (viewWindow.endRatio - viewWindow.startRatio) * width);
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(122, 133, 255, 0.14)';
  ctx.fillRect(vx, 0, vw, height);
  ctx.strokeStyle = 'rgba(147, 156, 255, 0.85)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(vx + 0.75, 0.75, Math.max(1, vw - 1.5), height - 1.5);

  // Playhead needle
  if (progressRatio > 0 && progressRatio < 1) {
    ctx.fillStyle = '#f4f4f5';
    ctx.fillRect(progressRatio * width, 0, 1.5, height);
  }
}

function drawMasterWaveform(
  canvas: HTMLCanvasElement,
  peaks: Float32Array | undefined,
  duration: number,
  progressRatio: number,
  viewWindow: TimelineViewportWindow,
  effectiveBeats: readonly EffectiveBeat[],
  downbeatRatios?: readonly number[],
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = canvas.clientWidth || 720;
  const height = canvas.clientHeight || 110;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const viewSpan = Math.max(0.001, viewWindow.endRatio - viewWindow.startRatio);
  const ratioToX = (r: number) => ((r - viewWindow.startRatio) / viewSpan) * width;
  const waveTop = RULER_HEIGHT_PX;
  const waveHeight = Math.max(24, height - waveTop);
  const midY = waveTop + waveHeight / 2;

  // Top ruler band background + hairline separator
  ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
  ctx.fillRect(0, 0, width, waveTop);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(0, waveTop - 1, width, 1);

  // Adaptive time ticks along top ruler
  if (duration > 0) {
    const visibleStartSec = viewWindow.startRatio * duration;
    const visibleEndSec = viewWindow.endRatio * duration;
    const visibleDuration = visibleEndSec - visibleStartSec;
    const tickStep = chooseRulerTickIntervalSec(visibleDuration, width, 84);
    const firstTick = Math.ceil(visibleStartSec / tickStep) * tickStep;

    ctx.font = '500 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    for (let t = firstTick; t <= visibleEndSec + 0.001; t += tickStep) {
      const x = ratioToX(t / duration);
      if (x < -10 || x > width + 10) continue;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(x, waveTop - 6, 1, 6);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
      ctx.fillRect(x, waveTop, 1, waveHeight);
      if (x < width - 34) {
        ctx.fillStyle = 'rgba(212, 212, 216, 0.72)';
        ctx.fillText(formatTrackTime(t), x + 4, RULER_HEIGHT_PX / 2);
      }
    }
  }

  // Downbeat bar gridlines & occasional bar numbers when zoomed in
  if (downbeatRatios && downbeatRatios.length > 0) {
    ctx.fillStyle = 'rgba(147, 156, 255, 0.18)';
    for (const ratio of downbeatRatios) {
      if (ratio < viewWindow.startRatio || ratio > viewWindow.endRatio) continue;
      ctx.fillRect(ratioToX(ratio), waveTop, 1, waveHeight);
    }

    if (duration > 0 && effectiveBeats.length > 0) {
      const visibleDownbeats = effectiveBeats.filter(
        (b) => b.isDownbeat && b.time / duration >= viewWindow.startRatio && b.time / duration <= viewWindow.endRatio,
      );
      const barPxAvg = visibleDownbeats.length > 1 ? width / visibleDownbeats.length : width;
      if (barPxAvg >= 36) {
        const barStep = barPxAvg >= 60 ? 1 : 2;
        ctx.font = '500 9.5px "JetBrains Mono", ui-monospace, monospace';
        ctx.fillStyle = 'rgba(147, 156, 255, 0.65)';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        for (const beat of visibleDownbeats) {
          if (beat.barIndex % barStep !== 0) continue;
          const x = ratioToX(beat.time / duration);
          if (x >= 2 && x <= width - 36) {
            ctx.fillText(`B${beat.barIndex + 1}`, x + 3, waveTop + 4);
          }
        }
      }
    }
  }

  // Subtle waveform centerline
  ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.fillRect(0, midY, width, 1);

  // Composite full-song waveform bars sliced to [viewWindow.startRatio, viewWindow.endRatio]
  const source = peaks ?? new Float32Array(200).fill(0.14);
  const totalLen = source.length;
  const barPitchPx = 2.6;
  const drawBars = Math.max(48, Math.floor(width / barPitchPx));
  const barSlot = width / drawBars;
  const barWidth = Math.max(1.2, barSlot - 0.9);
  const playedX = ratioToX(progressRatio);
  const maxAmpHeight = Math.max(12, waveHeight - 16);

  for (let i = 0; i < drawBars; i++) {
    const r0 = viewWindow.startRatio + (i / drawBars) * viewSpan;
    const r1 = viewWindow.startRatio + ((i + 1) / drawBars) * viewSpan;
    const idx0 = Math.max(0, Math.min(totalLen - 1, Math.floor(r0 * totalLen)));
    const idx1 = Math.max(idx0 + 1, Math.min(totalLen, Math.ceil(r1 * totalLen)));

    let peak = 0;
    for (let k = idx0; k < idx1; k++) {
      const val = source[k] ?? 0;
      if (val > peak) peak = val;
    }

    const x = i * barSlot;
    const barHeight = Math.max(2.5, peak * maxAmpHeight);
    const isPlayed = x <= playedX;

    ctx.fillStyle = isPlayed ? '#7a85ff' : '#a1a1aa';
    ctx.globalAlpha = isPlayed ? 0.9 : 0.36;
    ctx.fillRect(x, midY - barHeight / 2, barWidth, barHeight);

    // Bright inner energy core for crisp studio waveform readability
    if (barHeight > 8) {
      const coreH = barHeight * 0.42;
      ctx.fillStyle = isPlayed ? '#c7ccff' : '#e4e4e7';
      ctx.globalAlpha = isPlayed ? 0.52 : 0.22;
      ctx.fillRect(x, midY - coreH / 2, barWidth, coreH);
    }
  }
  ctx.globalAlpha = 1;
}

/**
 * Full-width, zoomable & horizontally scrollable Pro-DAW Master Song Waveform Timeline.
 * Supports full-song audio graphic rendering, 1x–16x horizontal zoom, cursor-anchored
 * Ctrl/Cmd+Wheel zooming, overview minimap panning, drag-to-loop section selection, and
 * draggable/keyboard-adjustable A/B boundary handles.
 */
export function TrackLoopTimeline({
  currentTime,
  duration,
  disabled,
  countInState,
  masterPeaks,
  loopEnabled,
  loopRange,
  snapToBars,
  effectiveBeats,
  downbeatRatios,
  zoom,
  viewWindow,
  followPlayhead,
  scrollViewportRef,
  onZoomChange,
  onStepZoom,
  onZoomToLoop,
  onToggleFollowPlayhead,
  onJumpToRatio,
  onViewportScroll,
  onViewportResize,
  onSeek,
  onDraftLoopChange,
  onCommitLoopRange,
}: TrackLoopTimelineProps) {
  const scrubberId = useId();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const masterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const dragModeRef = useRef<DragMode | null>(null);
  const anchorTimeRef = useRef(0);
  const originClientXRef = useRef(0);
  const hasDraggedRef = useRef(false);
  const latestDraftRef = useRef<TrackLoopRange | null>(null);
  const isMinimapDraggingRef = useRef(false);

  const [isTracking, setIsTracking] = useState(false);
  const [draftLoop, setDraftLoop] = useState<TrackLoopRange | null>(null);
  const [viewportWidth, setViewportWidth] = useState(0);

  const snapBeats = snapToBars ? effectiveBeats : undefined;
  const visibleLoop = loopEnabled ? (draftLoop ?? loopRange) : draftLoop;
  const progressRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
  const loopRatios = useMemo<readonly [number, number] | null>(() => {
    if (!visibleLoop || duration <= 0) return null;
    return [visibleLoop.startTime / duration, visibleLoop.endTime / duration];
  }, [visibleLoop, duration]);

  // Re-measure & redraw whenever the desktop window expands or shrinks
  useEffect(() => {
    const viewport = scrollViewportRef.current;
    if (!viewport) return;
    const syncSize = () => {
      setViewportWidth(viewport.clientWidth);
      onViewportResize();
    };
    syncSize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncSize);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [scrollViewportRef, onViewportResize]);

  // Ctrl/Cmd + Wheel zooms around cursor; Shift + Wheel scrolls horizontally
  useEffect(() => {
    const viewport = scrollViewportRef.current;
    if (!viewport) return;

    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const rect = viewport.getBoundingClientRect();
        const anchorPx = event.clientX - rect.left;
        const factor = event.deltaY < 0 ? 1.32 : 1 / 1.32;
        onZoomChange(zoom * factor, anchorPx);
        return;
      }
      if (event.shiftKey && Math.abs(event.deltaY) > 0 && zoom > 1) {
        event.preventDefault();
        viewport.scrollLeft += event.deltaY;
      }
    };

    viewport.addEventListener('wheel', handleWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', handleWheel);
  }, [scrollViewportRef, zoom, onZoomChange]);

  // Draw crisp high-DPI master song waveform & time/bar ruler
  useEffect(() => {
    const canvas = masterCanvasRef.current;
    if (!canvas) return;
    drawMasterWaveform(
      canvas,
      masterPeaks,
      duration,
      progressRatio,
      viewWindow,
      effectiveBeats,
      downbeatRatios,
    );
  }, [masterPeaks, duration, progressRatio, viewWindow, effectiveBeats, downbeatRatios, viewportWidth]);

  // Always draw full-song overview minimap (even at 1x) so zooming causes zero layout shift
  useEffect(() => {
    const canvas = minimapCanvasRef.current;
    if (!canvas) return;
    drawOverviewMinimap(canvas, masterPeaks, progressRatio, loopRatios, viewWindow);
  }, [masterPeaks, progressRatio, loopRatios, viewWindow, viewportWidth]);

  const clientXToTime = useCallback(
    (clientX: number): number => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || duration <= 0) return 0;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return ratio * duration;
    },
    [duration],
  );

  useEffect(() => {
    if (!isTracking) return;

    const handleMove = (event: PointerEvent) => {
      if (!dragModeRef.current) return;
      if (!hasDraggedRef.current && Math.abs(event.clientX - originClientXRef.current) < DRAG_THRESHOLD_PX) {
        return;
      }
      hasDraggedRef.current = true;
      const hoveredTime = clientXToTime(event.clientX);
      const next = normalizeTrackLoopRange(anchorTimeRef.current, hoveredTime, duration, snapBeats);
      latestDraftRef.current = next;
      setDraftLoop(next);
      onDraftLoopChange(next);
    };

    const handleEnd = (event: PointerEvent) => {
      const wasDrag = hasDraggedRef.current;
      const mode = dragModeRef.current;
      const committed = latestDraftRef.current;
      const clickedTime = anchorTimeRef.current;

      dragModeRef.current = null;
      hasDraggedRef.current = false;
      latestDraftRef.current = null;
      setIsTracking(false);
      setDraftLoop(null);
      onDraftLoopChange(null);

      if (wasDrag && committed) {
        onCommitLoopRange(committed);
        return;
      }
      if (event.type === 'pointerup' && mode === 'sweep') {
        onSeek(clickedTime);
      }
    };

    window.addEventListener('pointermove', handleMove, { passive: true });
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
    };
  }, [isTracking, clientXToTime, duration, snapBeats, onDraftLoopChange, onCommitLoopRange, onSeek]);

  const beginDrag = (mode: DragMode, anchorTime: number, clientX: number) => {
    if (disabled || duration <= 0) return;
    dragModeRef.current = mode;
    anchorTimeRef.current = anchorTime;
    originClientXRef.current = clientX;
    hasDraggedRef.current = mode !== 'sweep';
    latestDraftRef.current = loopRange;
    setIsTracking(true);
  };

  const handleTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || disabled || duration <= 0) return;
    const targetTime = clientXToTime(event.clientX);
    // Allow sweeping a loop section whenever Loop mode is active, or anytime via Alt+Drag
    if (!loopEnabled && !event.altKey) {
      onSeek(targetTime);
      return;
    }
    beginDrag('sweep', targetTime, event.clientX);
  };

  const handleNudgeBoundary = (which: 'start' | 'end', direction: -1 | 1) => {
    if (!loopRange || duration <= 0) return;
    const step = zoom >= 8 ? 0.25 : zoom >= 4 ? 0.5 : 1;
    const nextStart =
      which === 'start'
        ? Math.max(0, Math.min(loopRange.endTime - MIN_TRACK_LOOP_SEC, loopRange.startTime + direction * step))
        : loopRange.startTime;
    const nextEnd =
      which === 'end'
        ? Math.max(loopRange.startTime + MIN_TRACK_LOOP_SEC, Math.min(duration, loopRange.endTime + direction * step))
        : loopRange.endTime;
    const normalized = normalizeTrackLoopRange(nextStart, nextEnd, duration, snapBeats);
    if (normalized) onCommitLoopRange(normalized);
  };

  const handleMinimapPointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    if (zoom > 1.01) {
      onJumpToRatio(ratio);
    } else if (duration > 0) {
      onSeek(ratio * duration);
    }
  };

  const loopStartPct = visibleLoop && duration > 0 ? (visibleLoop.startTime / duration) * 100 : 0;
  const loopWidthPct =
    visibleLoop && duration > 0
      ? ((visibleLoop.endTime - visibleLoop.startTime) / duration) * 100
      : 0;
  const loopEndPct = loopStartPct + loopWidthPct;
  const visibleStartSec = viewWindow.startRatio * duration;
  const visibleEndSec = viewWindow.endRatio * duration;

  return (
    <div className={styles.masterTimelineSection}>
      <div className={styles.timelineMetaBar}>
        <div className={styles.timeReadoutGroup}>
          <span className={`${styles.primaryTimecode} mono-tabular`}>
            {formatTrackTime(currentTime)}
            <span className={styles.timeDivider}> / </span>
            {formatTrackTime(duration)}
          </span>
          <span className={`${styles.viewWindowBadge} mono-tabular`}>
            {zoom > 1.01 && duration > 0
              ? `Viewing ${formatTrackTime(visibleStartSec)} – ${formatTrackTime(visibleEndSec)} (${zoom.toFixed(zoom % 1 === 0 ? 0 : 1)}×)`
              : 'Full song (1×)'}
          </span>
        </div>

        <div className={styles.zoomControls} role="group" aria-label="Timeline zoom controls">
          <button
            type="button"
            className={styles.zoomIconBtn}
            disabled={disabled || zoom <= 1}
            aria-label="Zoom out timeline"
            title="Zoom out"
            onClick={() => onStepZoom('out')}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              zoom_out
            </span>
          </button>

          <div className={styles.zoomPresets}>
            {TIMELINE_ZOOM_PRESETS.map((preset) => {
              const isActive = Math.abs(zoom - preset) < 0.08;
              return (
                <button
                  key={preset}
                  type="button"
                  className={`${styles.zoomPresetBtn} ${isActive ? styles.zoomPresetActive : ''}`}
                  disabled={disabled}
                  aria-pressed={isActive}
                  onClick={() => onZoomChange(preset)}
                >
                  {preset === 1 ? 'Fit' : `${preset}×`}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className={styles.zoomIconBtn}
            disabled={disabled || zoom >= 16}
            aria-label="Zoom in timeline"
            title="Zoom in (or Ctrl/Cmd + Scroll)"
            onClick={() => onStepZoom('in')}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              zoom_in
            </span>
          </button>

          <button
            type="button"
            className={styles.loopBtn}
            disabled={disabled || !loopRange}
            title={loopRange ? 'Zoom timeline to fit the selected loop section' : 'Select a loop section first to zoom into it'}
            onClick={onZoomToLoop}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              fit_screen
            </span>
            <span>Zoom Section</span>
          </button>

          <button
            type="button"
            className={`${styles.loopBtn} ${followPlayhead && zoom > 1.01 ? styles.loopBtnActive : ''}`}
            disabled={disabled || zoom <= 1.01}
            aria-pressed={followPlayhead}
            title="Auto-scroll timeline to follow playhead while zoomed in"
            onClick={onToggleFollowPlayhead}
          >
            Follow
          </button>
        </div>
      </div>

      <div
        className={`${styles.minimapWrap} ${zoom <= 1.01 ? styles.minimapFull : ''}`}
        title={zoom > 1.01 ? 'Click or drag to pan across the full song' : 'Full-song overview (zoom in to pan a section)'}
      >
        <canvas
          ref={minimapCanvasRef}
          className={styles.minimapCanvas}
          onPointerDown={(event) => {
            if (event.button !== 0 || disabled) return;
            isMinimapDraggingRef.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
            handleMinimapPointer(event);
          }}
          onPointerMove={(event) => {
            if (!isMinimapDraggingRef.current) return;
            handleMinimapPointer(event);
          }}
          onPointerUp={(event) => {
            isMinimapDraggingRef.current = false;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={() => {
            isMinimapDraggingRef.current = false;
          }}
        />
      </div>

      <label htmlFor={scrubberId} className="sr-only">
        Song playback position
      </label>
      <input
        id={scrubberId}
        type="range"
        className="sr-only"
        min={0}
        max={duration > 0 ? duration : 100}
        step={0.5}
        value={currentTime}
        disabled={disabled}
        aria-valuetext={`${formatTrackTime(currentTime)} of ${formatTrackTime(duration)}`}
        onChange={(event) => onSeek(Number(event.target.value))}
      />

      <div className={styles.waveformViewportFrame}>
        <div
          ref={scrollViewportRef}
          className={`${styles.waveformScroller} ${disabled ? styles.railDisabled : ''}`}
          onScroll={onViewportScroll}
        >
          <div
            ref={trackRef}
            className={`${styles.waveformTrack} ${loopEnabled ? styles.railLoopMode : ''}`}
            style={{ inlineSize: `${zoom * 100}%` }}
            onPointerDown={handleTrackPointerDown}
          >
            <canvas
              ref={masterCanvasRef}
              className={styles.masterCanvas}
              style={viewportWidth > 0 ? { inlineSize: `${viewportWidth}px` } : undefined}
              aria-hidden="true"
            />

            {visibleLoop && (
              <>
                <div
                  className={styles.loopRegion}
                  style={{ insetInlineStart: `${loopStartPct}%`, inlineSize: `${loopWidthPct}%` }}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  className={styles.handle}
                  style={{ insetInlineStart: `${loopStartPct}%` }}
                  aria-label={`Adjust song loop start (${formatTrackTime(visibleLoop.startTime)})`}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (event.button !== 0) return;
                    beginDrag('start', visibleLoop.endTime, event.clientX);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                      event.preventDefault();
                      handleNudgeBoundary('start', event.key === 'ArrowLeft' ? -1 : 1);
                    }
                  }}
                />
                <button
                  type="button"
                  className={styles.handle}
                  style={{ insetInlineStart: `${loopEndPct}%` }}
                  aria-label={`Adjust song loop end (${formatTrackTime(visibleLoop.endTime)})`}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (event.button !== 0) return;
                    beginDrag('end', visibleLoop.startTime, event.clientX);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                      event.preventDefault();
                      handleNudgeBoundary('end', event.key === 'ArrowLeft' ? -1 : 1);
                    }
                  }}
                />
              </>
            )}

            <span
              className={styles.playhead}
              style={{ insetInlineStart: `${progressRatio * 100}%` }}
              aria-hidden="true"
            />
          </div>
        </div>

        {countInState && (
          <div className={styles.countInOverlay} role="status" aria-live="polite">
            <span className={styles.countInLabel}>COUNT-IN</span>
            <span className={`${styles.countInBeat} mono-tabular`}>{countInState.currentBeat}</span>
            <div className={styles.countInDots} aria-hidden="true">
              {Array.from({ length: countInState.beatsPerBar }, (_, idx) => {
                const beatNum = idx + 1;
                const isActive = beatNum === countInState.currentBeat;
                const isPassed = beatNum < countInState.currentBeat;
                return (
                  <span
                    key={beatNum}
                    className={`${styles.countInDot} ${
                      isActive ? styles.countInDotActive : isPassed ? styles.countInDotPassed : ''
                    }`}
                  />
                );
              })}
            </div>
            <span className={`${styles.countInMeta} mono-tabular`}>{countInState.bpm} BPM</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Song-level loop range readout and A/B boundary actions shown when Loop mode is active. */
export function SongLoopBar({
  loopRange,
  effectiveBeats,
  isPlaying,
  loopPass,
  snapToBars,
  onToggleSnapToBars,
  onSetLoopStart,
  onSetLoopEnd,
  onZoomToLoop,
  onClearLoopRange,
}: SongLoopBarProps) {
  const barLabel = loopRange ? formatLoopBarRange(loopRange, effectiveBeats) : null;
  const hasBeats = effectiveBeats.length > 0;

  return (
    <div className={styles.loopBar}>
      <div className={styles.loopMeta}>
        {loopRange ? (
          <>
            <Badge tone="accent">
              Loop {formatTrackTime(loopRange.startTime)} – {formatTrackTime(loopRange.endTime)}
            </Badge>
            {barLabel && <Badge tone="neutral">{barLabel}</Badge>}
            {isPlaying && <Badge tone="success">Pass {loopPass}</Badge>}
          </>
        ) : (
          <span>Drag across the song waveform (or Alt+Drag anytime) or click Set A / Set B to loop a section.</span>
        )}
      </div>

      <div className={styles.loopActions}>
        <Button variant="secondary" size="sm" onClick={onSetLoopStart}>
          Set A
        </Button>
        <Button variant="secondary" size="sm" onClick={onSetLoopEnd}>
          Set B
        </Button>
        {hasBeats && (
          <button
            type="button"
            className={`${styles.loopBtn} ${snapToBars ? styles.loopBtnActive : ''}`}
            aria-pressed={snapToBars}
            onClick={onToggleSnapToBars}
          >
            Snap Bars
          </button>
        )}
        {loopRange && (
          <>
            <Button variant="secondary" size="sm" icon="fit_screen" onClick={onZoomToLoop}>
              Zoom to Loop
            </Button>
            <Button variant="secondary" size="sm" icon="close" onClick={onClearLoopRange}>
              Clear
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
