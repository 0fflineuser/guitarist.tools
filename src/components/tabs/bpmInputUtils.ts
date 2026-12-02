export const DEFAULT_MIN_BPM = 30;
export const DEFAULT_MAX_BPM = 300;

/** Parses a free-form BPM draft string and clamps to `[min, max]`, falling back when empty or invalid. */
export function parseCommittedBpm(
  draft: string,
  fallback: number,
  min = DEFAULT_MIN_BPM,
  max = DEFAULT_MAX_BPM,
): number {
  const trimmed = draft.trim();
  if (!trimmed) return Math.max(min, Math.min(max, Math.round(fallback)));
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return Math.max(min, Math.min(max, Math.round(fallback)));
  return Math.max(min, Math.min(max, Math.round(parsed)));
}
