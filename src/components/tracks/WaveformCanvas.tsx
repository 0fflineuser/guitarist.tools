import { useEffect, useRef, useState } from 'react';
import styles from '../../pages/TrackExtractionPage.module.css';

interface WaveformCanvasProps {
  readonly peaks: Float32Array | undefined;
  readonly downbeatRatios?: readonly number[];
  readonly loopRatios?: readonly [number, number] | null;
  readonly progressRatio: number;
  readonly viewStartRatio?: number;
  readonly viewEndRatio?: number;
  readonly color: string;
  readonly isInactive: boolean;
  readonly onSeekRatio: (ratio: number, snapToBar: boolean) => void;
  readonly onWheelNavigate?: (deltaX: number, deltaY: number, isZoomGesture: boolean, anchorRatio: number) => void;
}

/**
 * High-DPI stem waveform canvas synchronized with the master timeline's [viewStartRatio, viewEndRatio]
 * zoom viewport. Uses ResizeObserver so expanding the window immediately redraws at full width.
 */
export function WaveformCanvas({
  peaks,
  downbeatRatios,
  loopRatios,
  progressRatio,
  viewStartRatio = 0,
  viewEndRatio = 1,
  color,
  isInactive,
  onSeekRatio,
  onWheelNavigate,
}: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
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

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || 360;
    const height = canvas.clientHeight || 42;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const viewSpan = Math.max(0.001, viewEndRatio - viewStartRatio);
    const ratioToX = (songRatio: number) => ((songRatio - viewStartRatio) / viewSpan) * width;

    // Loop highlight overlay mapped to visible zoom window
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

    // Downbeat gridlines within visible window
    if (downbeatRatios && downbeatRatios.length > 0) {
      ctx.fillStyle = '#9ca3af';
      ctx.globalAlpha = isInactive ? 0.08 : 0.18;
      for (const ratio of downbeatRatios) {
        if (ratio < viewStartRatio || ratio > viewEndRatio) continue;
        const x = ratioToX(ratio);
        ctx.fillRect(x, 0, 1, height);
      }
    }

    // Draw high-resolution peaks aggregated to fit current canvas pixel width cleanly
    const sourcePeaks = peaks ?? new Float32Array(120).fill(0.14);
    const totalLen = sourcePeaks.length;
    const barPitchPx = 3;
    const drawBars = Math.max(32, Math.floor(width / barPitchPx));
    const barSlot = width / drawBars;
    const barWidth = Math.max(1.25, barSlot - 1.2);
    const midY = height / 2;
    const playedX = ratioToX(progressRatio);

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
      const isPlayed = x <= playedX;

      ctx.fillStyle = color;
      ctx.globalAlpha = isInactive ? 0.16 : isPlayed ? 0.92 : 0.34;
      ctx.fillRect(x, midY - barHeight / 2, barWidth, barHeight);
    }

    // Playhead indicator
    if (progressRatio >= viewStartRatio && progressRatio <= viewEndRatio && progressRatio > 0 && progressRatio < 1) {
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = '#7a85ff';
      ctx.fillRect(playedX, 0, 1.5, height);
    }
  }, [
    peaks,
    downbeatRatios,
    loopRatios,
    progressRatio,
    viewStartRatio,
    viewEndRatio,
    color,
    isInactive,
    sizeTick,
  ]);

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
}
