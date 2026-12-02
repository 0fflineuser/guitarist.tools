/**
 * Pure formatting and elapsed/ETA math helpers for real-time track separation progress.
 */

export function computeElapsedSeconds(isoTimestamp: string | null | undefined, nowMs: number): number {
  if (!isoTimestamp) return 0;
  const parsed = Date.parse(isoTimestamp);
  if (Number.isNaN(parsed)) return 0;
  return Math.max(0, Math.floor((nowMs - parsed) / 1000));
}

export function formatElapsedClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatEtaDuration(etaSeconds: number | null | undefined): string | null {
  if (etaSeconds == null || !Number.isFinite(etaSeconds) || etaSeconds < 0) return null;
  const rounded = Math.round(etaSeconds);
  if (rounded < 60) return `~${rounded}s left`;
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;
  if (hours > 0) {
    return `~${hours}h ${String(minutes).padStart(2, '0')}m left`;
  }
  return `~${minutes}m ${String(seconds).padStart(2, '0')}s left`;
}

export function formatTimeSince(isoTimestamp: string | null | undefined, nowMs: number): string | null {
  if (!isoTimestamp) return null;
  const elapsed = computeElapsedSeconds(isoTimestamp, nowMs);
  if (elapsed < 3) return 'just now';
  if (elapsed < 60) return `${elapsed}s ago`;
  const minutes = Math.floor(elapsed / 60);
  const seconds = elapsed % 60;
  return `${minutes}m ${String(seconds).padStart(2, '0')}s ago`;
}

export function formatStageCounter(
  completed: number | null | undefined,
  total: number | null | undefined,
  unit: string | null | undefined,
): string | null {
  if (completed == null || total == null || total <= 0) return null;
  const suffix = unit ? ` ${unit}` : '';
  return `${completed} / ${total}${suffix}`;
}
