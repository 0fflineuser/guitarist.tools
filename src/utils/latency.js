import { getSharedAudioContext } from './audioContext';
import { usePersistentState } from './storage';

const STORAGE_KEY = 'rhythm_latency_compensation';

function defaultLatencyMs() {
  try {
    const ctx = getSharedAudioContext();
    const ms = Math.round(((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000);
    return ms > 0 ? ms : 80;
  } catch {
    return 80;
  }
}

/** Round-trip latency compensation in ms, shared by every timing trainer. */
export function useLatency() {
  const [latency, setLatency] = usePersistentState(STORAGE_KEY, null);
  return [latency ?? defaultLatencyMs(), setLatency];
}

/**
 * Suggests a latency from raw hit offsets (attack time minus target time, ms).
 * Uses the median so a few sloppy hits do not skew the result.
 */
export function suggestLatency(rawOffsetsMs) {
  if (rawOffsetsMs.length < 4) return null;
  const sorted = [...rawOffsetsMs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.max(0, Math.min(300, Math.round(median / 5) * 5));
}

/** Timing windows shared by the rhythm trainers (seconds). */
export const PERFECT_WINDOW = 0.06;
export const GOOD_WINDOW = 0.12;
