import { useEffect, useRef } from 'react';
import styles from '../../pages/TrackExtractionPage.module.css';

interface WaveformCanvasProps {
  readonly peaks: Float32Array | undefined;
  readonly progressRatio: number;
  readonly color: string;
  readonly isInactive: boolean;
  readonly onSeekRatio: (ratio: number) => void;
}

export function WaveformCanvas({
  peaks,
  progressRatio,
  color,
  isInactive,
  onSeekRatio,
}: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 360;
    const height = canvas.clientHeight || 38;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const bars = peaks ?? new Float32Array(60).fill(0.14);
    const barSlot = width / bars.length;
    const barWidth = Math.max(1.25, barSlot - 1.5);
    const midY = height / 2;
    const playedX = progressRatio * width;

    for (let i = 0; i < bars.length; i++) {
      const x = i * barSlot;
      const barHeight = Math.max(2, (bars[i] ?? 0) * (height - 4));
      const isPlayed = x <= playedX;

      ctx.fillStyle = color;
      ctx.globalAlpha = isInactive ? 0.16 : isPlayed ? 0.92 : 0.34;
      ctx.fillRect(x, midY - barHeight / 2, barWidth, barHeight);
    }

    if (progressRatio > 0 && progressRatio < 1) {
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = '#7a85ff';
      ctx.fillRect(playedX, 0, 1.5, height);
    }
  }, [peaks, progressRatio, color, isInactive]);

  const handleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (event.clientX - rect.left) / rect.width;
    onSeekRatio(Math.max(0, Math.min(1, ratio)));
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
