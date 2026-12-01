import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { PlaybackTimeListener } from '../../tracks/useMultiTrackAudio';
import styles from '../../pages/TrackExtractionPage.module.css';

interface WaveformCanvasProps {
  readonly peaks: Float32Array | undefined;
  readonly downbeatRatios?: readonly number[];
  readonly loopRatios?: readonly [number, number] | null;
  readonly duration: number;
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly viewStartRatio?: number;
  readonly viewEndRatio?: number;
  readonly color: string;
  readonly isInactive: boolean;
  readonly onSeekRatio: (ratio: number, snapToBar: boolean) => void;
  readonly onWheelNavigate?: (
    deltaX: number,
    deltaY: number,
    isZoomGesture: boolean,
    anchorRatio: number,
  ) => void;
}

interface WaveformStaticCache {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly unplayed: HTMLCanvasElement;
  readonly played: HTMLCanvasElement;
}

function buildStemStaticLayers(
  width: number,
  height: number,
  dpr: number,
  peaks: Float32Array | undefined,
  downbeatRatios: readonly number[] | undefined,
  loopRatios: readonly [number, number] | null | undefined,
  viewStartRatio: number,
  viewEndRatio: number,
  color: string,
  isInactive: boolean,
): WaveformStaticCache | null {
  const pxW = Math.max(1, Math.round(width * dpr));
  const pxH = Math.max(1, Math.round(height * dpr));
  const unplayed = document.createElement('canvas');
  const played = document.createElement('canvas');
  unplayed.width = pxW;
  unplayed.height = pxH;
  played.width = pxW;
  played.height = pxH;

  const uCtx = unplayed.getContext('2d');
  const pCtx = played.getContext('2d');
  if (!uCtx || !pCtx) return null;

  const viewSpan = Math.max(0.001, viewEndRatio - viewStartRatio);
  const ratioToX = (songRatio: number) => ((songRatio - viewStartRatio) / viewSpan) * width;

  const paintBackdrop = (ctx: CanvasRenderingContext2D) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (loopRatios) {
      const [startRatio, endRatio] = loopRatios;
      const visibleStart = Math.max(startRatio, viewStartRatio);
      const visibleEnd = Math.min(endRatio, viewEndRatio);
      if (visibleEnd > visibleStart) {
        const startX = ratioToX(visibleStart);
        const spanW = Math.max(2, ratioToX(visibleEnd) - startX);
        ctx.fillStyle = '#7a85ff';
        ctx.globalAlpha = isInactive ? 0.08 : 0.16;
        ctx.fillRect(startX, 0, spanW, height);
        ctx.globalAlpha = isInactive ? 0.25 : 0.65;
        if (startRatio >= viewStartRatio && startRatio <= viewEndRatio) {
          ctx.fillRect(ratioToX(startRatio), 0, 1.5, height);
        }
        if (endRatio >= viewStartRatio && endRatio <= viewEndRatio) {
          ctx.fillRect(ratioToX(endRatio) - 1.5, 0, 1.5, height);
        }
      }
    }

    if (downbeatRatios && downbeatRatios.length > 0) {
      ctx.fillStyle = '#9ca3af';
      ctx.globalAlpha = isInactive ? 0.08 : 0.18;
      for (const ratio of downbeatRatios) {
        if (ratio < viewStartRatio || ratio > viewEndRatio) continue;
        ctx.fillRect(ratioToX(ratio), 0, 1, height);
      }
    }
  };

  paintBackdrop(uCtx);
  paintBackdrop(pCtx);

  const sourcePeaks = peaks ?? new Float32Array(120).fill(0.14);
  const totalLen = sourcePeaks.length;
  const barPitchPx = 3;
  const drawBars = Math.max(32, Math.floor(width / barPitchPx));
  const barSlot = width / drawBars;
  const barWidth = Math.max(1.25, barSlot - 1.2);
  const midY = height / 2;

  uCtx.fillStyle = color;
  uCtx.globalAlpha = isInactive ? 0.16 : 0.34;
  pCtx.fillStyle = color;
  pCtx.globalAlpha = isInactive ? 0.16 : 0.92;

  for (let i = 0; i < drawBars; i++) {
    const r0 = viewStartRatio + (i / drawBars) * viewSpan;
    const r1 = viewStartRatio + ((i + 1) / drawBars) * viewSpan;
    const idx0 = Math.max(0, Math.min(totalLen - 1, Math.floor(r0 * totalLen)));
    const idx1 = Math.max(idx0 + 1, Math.min(totalLen, Math.ceil(r1 * totalLen)));

    let peak = 0;
    for (let k = idx0; k < idx1; k++) {
      const val = sourcePeaks[k] ?? 0;
      if (val > peak) peak = val;
    }

    const x = i * barSlot;
    const barHeight = Math.max(2, peak * (height - 4));
    const y = midY - barHeight / 2;
    uCtx.fillRect(x, y, barWidth, barHeight);
    pCtx.fillRect(x, y, barWidth, barHeight);
  }

  return { width, height, dpr, unplayed, played };
}

function compositeStemFrame(
  canvas: HTMLCanvasElement,
  cache: WaveformStaticCache,
  progressRatio: number,
  viewStartRatio: number,
  viewEndRatio: number,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { width, height, dpr, unplayed, played } = cache;
  const targetW = unplayed.width;
  const targetH = unplayed.height;
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(unplayed, 0, 0);

  const viewSpan = Math.max(0.001, viewEndRatio - viewStartRatio);
  const localRatio = (progressRatio - viewStartRatio) / viewSpan;
  const playedPx = Math.max(0, Math.min(targetW, Math.round(localRatio * targetW)));

  if (playedPx > 0) {
    ctx.drawImage(played, 0, 0, playedPx, targetH, 0, 0, playedPx, targetH);
  }

  if (
    progressRatio >= viewStartRatio &&
    progressRatio <= viewEndRatio &&
    progressRatio > 0 &&
    progressRatio < 1
  ) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = '#7a85ff';
    ctx.fillRect(localRatio * width, 0, 1.5, height);
    ctx.globalAlpha = 1;
  }
}

/**
 * High-DPI stem waveform canvas synchronized with the master timeline's [viewStartRatio, viewEndRatio]
 * zoom viewport. Pre-renders static peaks into cached offscreen layers and blits playhead progress
 * directly via `subscribeTime` without React re-renders or canvas backing-store reallocations.
 */
export const WaveformCanvas = memo(function WaveformCanvas({
  peaks,
  downbeatRatios,
  loopRatios,
  duration,
  getCurrentTime,
  subscribeTime,
  viewStartRatio = 0,
  viewEndRatio = 1,
  color,
  isInactive,
  onSeekRatio,
  onWheelNavigate,
}: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cacheRef = useRef<WaveformStaticCache | null>(null);
  const lastBlitPixelRef = useRef<number>(-2);
  const [sizeTick, setSizeTick] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      setSizeTick((t) => t + 1);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !onWheelNavigate) return;

    const handleWheel = (event: WheelEvent) => {
      const isZoomGesture = event.ctrlKey || event.metaKey;
      const isHorizontalPan = Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey;
      if (!isZoomGesture && !isHorizontalPan) return;

      const rect = canvas.getBoundingClientRect();
      const anchorRatio =
        rect.width > 0 ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) : 0.5;
      event.preventDefault();
      onWheelNavigate(event.deltaX, event.deltaY, isZoomGesture, anchorRatio);
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [onWheelNavigate]);

  const drawAtTime = useCallback(
    (timeSec: number, force = false) => {
      const canvas = canvasRef.current;
      const cache = cacheRef.current;
      if (!canvas || !cache) return;
      const progressRatio = duration > 0 ? Math.max(0, Math.min(1, timeSec / duration)) : 0;
      const viewSpan = Math.max(0.001, viewEndRatio - viewStartRatio);
      const localRatio = (progressRatio - viewStartRatio) / viewSpan;
      const quantizedPx =
        progressRatio > 0 && progressRatio < 1
          ? Math.max(-1, Math.min(cache.unplayed.width + 1, Math.round(localRatio * cache.unplayed.width)))
          : progressRatio >= 1
            ? cache.unplayed.width + 2
            : -2;

      if (!force && quantizedPx === lastBlitPixelRef.current) return;
      lastBlitPixelRef.current = quantizedPx;
      compositeStemFrame(canvas, cache, progressRatio, viewStartRatio, viewEndRatio);
    },
    [duration, viewStartRatio, viewEndRatio],
  );

  // Rebuild static offscreen layers ONLY when peaks, zoom window, styling, or canvas size change
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || 360;
    const height = canvas.clientHeight || 42;

    cacheRef.current = buildStemStaticLayers(
      width,
      height,
      dpr,
      peaks,
      downbeatRatios,
      loopRatios,
      viewStartRatio,
      viewEndRatio,
      color,
      isInactive,
    );
    drawAtTime(getCurrentTime(), true);
  }, [
    peaks,
    downbeatRatios,
    loopRatios,
    viewStartRatio,
    viewEndRatio,
    color,
    isInactive,
    sizeTick,
    getCurrentTime,
    drawAtTime,
  ]);

  // Fast 60fps compositor-pixel blit on playback clock ticks (zero React re-renders)
  useEffect(() => {
    return subscribeTime((timeSec) => drawAtTime(timeSec, false));
  }, [subscribeTime, drawAtTime]);

  const handleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const localRatio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const songRatio = viewStartRatio + localRatio * (viewEndRatio - viewStartRatio);
    onSeekRatio(Math.max(0, Math.min(1, songRatio)), event.shiftKey);
  };

  return (
    <canvas
      ref={canvasRef}
      className={styles.waveformCanvas}
      aria-hidden="true"
      onClick={handleClick}
    />
  );
});
