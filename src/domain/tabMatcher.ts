import type { TabNote } from './tabModel';

export interface ScheduledTabTarget {
  colId: string;
  expectedAtMs: number;
  notes: readonly TabNote[];
  hasPalmMute: boolean;
  status: 'pending' | 'hit' | 'miss';
}

/** Early/late tolerance windows (ms) tuned for 140+ BPM guitar riffs with hardware latency compensation. */
export const PITCH_EARLY_MS = 140;
export const PITCH_LATE_MS = 210;
export const ONSET_EARLY_MS = 95;
export const ONSET_LATE_MS = 125;
export const MISS_GRACE_MS = 230;

function pitchClass(midi: number): number {
  return ((midi % 12) + 12) % 12;
}

/** Checks if a live detected MIDI note matches a target guitar tab column (including bends & octave harmonics). */
export function doesMidiMatchColumn(playedMidi: number, notes: readonly TabNote[]): boolean {
  const playedPc = pitchClass(playedMidi);
  return notes.some((n) => {
    if (n.midiNote === playedMidi) return true;
    if (pitchClass(n.midiNote) === playedPc) return true;
    // Allow ±1 semitone tolerance on bent notes or fast vibrato
    if ((n.technique === 'b' || n.technique === 'v') && Math.abs(n.midiNote - playedMidi) <= 2) {
      return true;
    }
    return false;
  });
}

/**
 * Matches a latency-compensated live pitch sample against the closest pending target
 * inside `[-PITCH_EARLY_MS, +PITCH_LATE_MS]`. Returns the matched `colId` or null.
 */
export function matchPitchToTargets(
  targets: ScheduledTabTarget[],
  playedMidi: number,
  compensatedEventMs: number,
): string | null {
  let best: ScheduledTabTarget | null = null;
  let bestAbsDelta = Infinity;

  for (const t of targets) {
    if (t.status !== 'pending' || t.notes.length === 0) continue;
    const delta = compensatedEventMs - t.expectedAtMs;
    if (delta < -PITCH_EARLY_MS || delta > PITCH_LATE_MS) continue;
    if (!doesMidiMatchColumn(playedMidi, t.notes)) continue;

    const absDelta = Math.abs(delta);
    if (absDelta < bestAbsDelta) {
      bestAbsDelta = absDelta;
      best = t;
    }
  }

  if (!best) return null;
  best.status = 'hit';
  return best.colId;
}

/**
 * Matches a sub-millisecond CoreAudio AM4 pick onset against a pending palm-muted (`pm`)
 * target when rapid muted chugs decay too quickly for steady YIN pitch tracking.
 */
export function matchOnsetToPalmMuteTarget(
  targets: ScheduledTabTarget[],
  compensatedOnsetMs: number,
  recentMidi: number | null,
): string | null {
  let best: ScheduledTabTarget | null = null;
  let bestAbsDelta = Infinity;

  for (const t of targets) {
    if (t.status !== 'pending' || !t.hasPalmMute) continue;
    const delta = compensatedOnsetMs - t.expectedAtMs;
    if (delta < -ONSET_EARLY_MS || delta > ONSET_LATE_MS) continue;
    // If we have a recent steady pitch, prefer matching targets or accept pure rhythmic muted chugs
    const pitchBoost = recentMidi !== null && doesMidiMatchColumn(recentMidi, t.notes) ? -25 : 0;
    const score = Math.abs(delta) + pitchBoost;
    if (score < bestAbsDelta) {
      bestAbsDelta = score;
      best = t;
    }
  }

  if (!best) return null;
  best.status = 'hit';
  return best.colId;
}

/** Marks targets whose grace window has elapsed as `'miss'` and returns newly missed `colId`s. */
export function collectExpiredMisses(targets: ScheduledTabTarget[], nowMs: number): string[] {
  const missed: string[] = [];
  for (const t of targets) {
    if (t.status === 'pending' && nowMs > t.expectedAtMs + MISS_GRACE_MS) {
      t.status = 'miss';
      missed.push(t.colId);
    }
  }
  return missed;
}
