export const MIN_SYNC_COMPENSATION_MS = 0;
export const MAX_SYNC_COMPENSATION_MS = 450;
const FALLBACK_OUTPUT_LATENCY_MS = 45;
const FALLBACK_INPUT_CAPTURE_LATENCY_MS = 95;
const STORAGE_KEY = 'gt:video-recording-sync-ms:v1';

export function clampSyncCompensationMs(ms: number): number {
  if (!Number.isFinite(ms)) return FALLBACK_OUTPUT_LATENCY_MS + FALLBACK_INPUT_CAPTURE_LATENCY_MS;
  return Math.round(Math.max(MIN_SYNC_COMPENSATION_MS, Math.min(MAX_SYNC_COMPENSATION_MS, ms)));
}

/**
 * Estimates initial round-trip latency (output playback + getUserMedia capture buffer)
 * so the recorded backing track is delayed to align with live guitar input.
 */
export function estimateDefaultSyncCompensationMs(
  baseLatencySec?: number,
  outputLatencySec?: number,
  inputTrackLatencySec?: number,
): number {
  const reportedOutMs =
    ((Number.isFinite(baseLatencySec) ? (baseLatencySec ?? 0) : 0) +
      (Number.isFinite(outputLatencySec) ? (outputLatencySec ?? 0) : 0)) *
    1000;
  const reportedInMs =
    (Number.isFinite(inputTrackLatencySec) ? (inputTrackLatencySec ?? 0) : 0) * 1000;

  const effectiveOutMs = reportedOutMs > 5 ? reportedOutMs : FALLBACK_OUTPUT_LATENCY_MS;
  const effectiveInMs = reportedInMs > 5 ? reportedInMs : FALLBACK_INPUT_CAPTURE_LATENCY_MS;
  return clampSyncCompensationMs(effectiveOutMs + effectiveInMs);
}

/**
 * Computes robust median latency (ms) from detected pick-on-the-beat offsets,
 * rejecting wild outliers (> 120ms from median) when at least 3 hits are captured.
 */
export function computeCalibratedLatencyMs(deltasMs: readonly number[]): number | null {
  const valid = deltasMs
    .filter((d) => Number.isFinite(d) && d >= -40 && d <= MAX_SYNC_COMPENSATION_MS)
    .sort((a, b) => a - b);

  if (valid.length === 0) return null;

  const mid = Math.floor(valid.length / 2);
  const rawMedian =
    valid.length % 2 === 1 ? valid[mid]! : (valid[mid - 1]! + valid[mid]!) / 2;

  const inliers =
    valid.length >= 3 ? valid.filter((d) => Math.abs(d - rawMedian) <= 120) : valid;
  const finalList = inliers.length > 0 ? inliers : valid;
  const finalMid = Math.floor(finalList.length / 2);
  const median =
    finalList.length % 2 === 1
      ? finalList[finalMid]!
      : (finalList[finalMid - 1]! + finalList[finalMid]!) / 2;

  return clampSyncCompensationMs(Math.max(0, median));
}

function normalizeDeviceKey(deviceLabel: string): string {
  const trimmed = deviceLabel.trim().toLowerCase();
  return trimmed || '__default__';
}

export function loadSavedSyncCompensationMs(deviceLabel: string): number | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const val = parsed[normalizeDeviceKey(deviceLabel)];
    return typeof val === 'number' && Number.isFinite(val)
      ? clampSyncCompensationMs(val)
      : null;
  } catch {
    return null;
  }
}

export function saveSyncCompensationMs(deviceLabel: string, ms: number): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const existing: Record<string, number> = raw
      ? (JSON.parse(raw) as Record<string, number>)
      : {};
    existing[normalizeDeviceKey(deviceLabel)] = clampSyncCompensationMs(ms);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(existing));
  } catch {
    // Ignore storage write errors.
  }
}
