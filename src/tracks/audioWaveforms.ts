import { stemAudioUrl } from './tracksApi';
import type { StemMetadata } from './types';

const DEFAULT_PEAK_BARS = 140;

export interface DecodedStemSet {
  readonly buffers: Record<string, AudioBuffer>;
  readonly waveforms: Record<string, Float32Array>;
  readonly duration: number;
}

/** Fetches and decodes all extracted audio stems in parallel and computes normalized waveform peaks. */
export async function loadAndDecodeStems(
  ctx: AudioContext,
  apiBaseUrl: string,
  jobId: string,
  stems: readonly StemMetadata[],
): Promise<DecodedStemSet> {
  const entries = await Promise.all(
    stems.map(async (stem) => {
      const response = await fetch(stemAudioUrl(apiBaseUrl, jobId, stem.id));
      if (!response.ok) {
        throw new Error(`Failed to load ${stem.label} stem`);
      }
      const arrayBuffer = await response.arrayBuffer();
      const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
      return [stem.id, audioBuffer] as const;
    }),
  );

  const buffers: Record<string, AudioBuffer> = {};
  const waveforms: Record<string, Float32Array> = {};
  let duration = 0;

  for (const [id, buffer] of entries) {
    buffers[id] = buffer;
    waveforms[id] = computeWaveformPeaks(buffer);
    if (buffer.duration > duration) duration = buffer.duration;
  }

  return { buffers, waveforms, duration };
}

/** Downsamples an AudioBuffer channel into normalized [0, 1] peak bars for canvas waveform rendering. */
export function computeWaveformPeaks(buffer: AudioBuffer, bars = DEFAULT_PEAK_BARS): Float32Array {
  const channelData = buffer.getChannelData(0);
  const peaks = new Float32Array(bars);
  const blockSize = Math.max(1, Math.floor(channelData.length / bars));

  let maxPeak = 0.001;
  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = Math.min(start + blockSize, channelData.length);
    let peak = 0;
    for (let j = start; j < end; j += Math.max(1, Math.floor(blockSize / 64))) {
      const magnitude = Math.abs(channelData[j] ?? 0);
      if (magnitude > peak) peak = magnitude;
    }
    peaks[i] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  for (let i = 0; i < bars; i++) {
    peaks[i] = (peaks[i] ?? 0) / maxPeak;
  }
  return peaks;
}

export function formatTrackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatTrackFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
