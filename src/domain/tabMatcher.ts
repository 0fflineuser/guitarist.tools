import { scoreTargetsWithHarmonicComb } from '../audio/harmonicComb';
import type { TabNote } from './tabModel';

export type NoteMatchStatus = 'hit' | 'miss';

export interface ScheduledTabTarget {
  colId: string;
  iteration: number;
  expectedAtMs: number;
  notes: readonly TabNote[];
  hasPalmMute: boolean;
  status: 'pending' | NoteMatchStatus;
  /** Number of spectral harmonic-comb frames confirming this chord/note (temporal persistence). */
  spectralConfirmCount?: number;
}

export interface TargetMatchRef {
  colId: string;
  iteration: number;
}

export interface MatchUpdateResult {
  changed: boolean;
  visibleMap: Record<string, NoteMatchStatus>;
  passNumber: number;
}

/** Early/late tolerance windows (ms) tuned for 140+ BPM guitar riffs with hardware latency compensation. */
export const PITCH_EARLY_MS = 140;
export const PITCH_LATE_MS = 210;
export const ONSET_EARLY_MS = 95;
export const ONSET_LATE_MS = 125;
export const MISS_GRACE_MS = 230;

/**
 * Checks if a live detected MIDI note matches a target guitar tab column with strict octave
 * discipline (preventing octave-off notes from passing falsely), while allowing bend/vibrato
 * pitch excursion and +12 octave harmonics on explicit harmonic notes.
 */
export function doesMidiMatchColumn(playedMidi: number, notes: readonly TabNote[]): boolean {
  return notes.some((n) => {
    if (n.midiNote === playedMidi) return true;
    // Allow ±2 semitone tolerance on bent notes or vibrato
    if ((n.technique === 'b' || n.technique === 'v') && Math.abs(n.midiNote - playedMidi) <= 2) {
      return true;
    }
    // Natural & pinch harmonics frequently lock onto an octave above the fretted/written pitch
    if (n.harmonic && (playedMidi === n.midiNote + 12 || playedMidi === n.midiNote + 24)) {
      return true;
    }
    return false;
  });
}

/**
 * Matches a latency-compensated live pitch sample against the closest pending target
 * inside `[-PITCH_EARLY_MS, +PITCH_LATE_MS]`. Returns the matched `{ colId, iteration }` or null.
 */
export function matchPitchToTargets(
  targets: ScheduledTabTarget[],
  playedMidi: number,
  compensatedEventMs: number,
): TargetMatchRef | null {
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
  return { colId: best.colId, iteration: best.iteration };
}

/**
 * Matches a sub-millisecond CoreAudio AM4 pick onset against a pending palm-muted (`pm`)
 * target when rapid muted chugs decay too quickly for steady YIN pitch tracking.
 */
export function matchOnsetToPalmMuteTarget(
  targets: ScheduledTabTarget[],
  compensatedOnsetMs: number,
  recentMidi: number | null,
): TargetMatchRef | null {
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
  return { colId: best.colId, iteration: best.iteration };
}

/** Marks targets whose grace window has elapsed as `'miss'` and returns newly missed refs. */
export function collectExpiredMisses(targets: ScheduledTabTarget[], nowMs: number): TargetMatchRef[] {
  const missed: TargetMatchRef[] = [];
  for (const t of targets) {
    if (t.status === 'pending' && nowMs > t.expectedAtMs + MISS_GRACE_MS) {
      t.status = 'miss';
      missed.push({ colId: t.colId, iteration: t.iteration });
    }
  }
  return missed;
}

/**
 * Tracks real-time guitar note matching independently per loop iteration.
 * Separates lookahead targets (next pass) and grace-window targets (previous pass) by
 * `iteration`, so each loop pass grades from a clean slate without stacking prior hits.
 */
export class TabMatchSession {
  private targets: ScheduledTabTarget[] = [];
  private activeIteration = -1;
  private mapsByIteration = new Map<number, Record<string, NoteMatchStatus>>();

  public reset(): void {
    this.targets = [];
    this.activeIteration = -1;
    this.mapsByIteration.clear();
  }

  public getPassNumber(): number {
    return this.activeIteration >= 0 ? this.activeIteration + 1 : 1;
  }

  public getVisibleMap(): Record<string, NoteMatchStatus> {
    if (this.activeIteration < 0) return {};
    return { ...(this.mapsByIteration.get(this.activeIteration) ?? {}) };
  }

  public scheduleTarget(
    colId: string,
    expectedAtMs: number,
    notes: readonly TabNote[],
    iteration: number,
  ): void {
    if (notes.length === 0) return;
    const entry: ScheduledTabTarget = {
      colId,
      iteration,
      expectedAtMs,
      notes,
      hasPalmMute: notes.some((n) => n.technique === 'pm'),
      status: 'pending',
    };

    const existingIdx = this.targets.findIndex(
      (t) => t.iteration === iteration && t.colId === colId,
    );
    if (existingIdx >= 0) {
      this.targets[existingIdx] = entry;
    } else {
      this.targets.push(entry);
    }

    if (this.targets.length > 64) {
      const minKeep = iteration - 1;
      this.targets = this.targets.filter((t) => t.iteration >= minKeep);
      if (this.targets.length > 96) {
        this.targets.splice(0, this.targets.length - 96);
      }
    }
  }

  public recordPitch(playedMidi: number, compensatedEventMs: number): MatchUpdateResult {
    return this.applyHit(matchPitchToTargets(this.targets, playedMidi, compensatedEventMs));
  }

  /**
   * Verifies pending targets (single notes, double-stops, power chords, and full chords) using
   * target-guided FFT harmonic-comb scoring with temporal persistence (2 frames or strong SNR).
   */
  public recordSpectralFrame(
    samples: Float32Array,
    sampleRate: number,
    compensatedEventMs: number,
  ): MatchUpdateResult {
    let best: ScheduledTabTarget | null = null;
    let bestAbsDelta = Infinity;
    for (const t of this.targets) {
      if (t.status !== 'pending' || t.notes.length === 0) continue;
      const delta = compensatedEventMs - t.expectedAtMs;
      if (delta < -PITCH_EARLY_MS || delta > PITCH_LATE_MS) continue;
      const absDelta = Math.abs(delta);
      if (absDelta < bestAbsDelta) {
        bestAbsDelta = absDelta;
        best = t;
      }
    }
    if (!best) {
      return {
        changed: false,
        visibleMap: this.getVisibleMap(),
        passNumber: this.getPassNumber(),
      };
    }

    const comb = scoreTargetsWithHarmonicComb(samples, sampleRate, best.notes);
    if (!comb.isHit) {
      return {
        changed: false,
        visibleMap: this.getVisibleMap(),
        passNumber: this.getPassNumber(),
      };
    }

    const minSnr = comb.notes.reduce((acc, n) => Math.min(acc, n.snr), Infinity);
    const nextConfirm = (best.spectralConfirmCount ?? 0) + 1;
    best.spectralConfirmCount = nextConfirm;
    // Require 2 confirming frames (temporal persistence) unless harmonic SNR is unmistakably strong
    if (nextConfirm < 2 && minSnr < 6.0) {
      return {
        changed: false,
        visibleMap: this.getVisibleMap(),
        passNumber: this.getPassNumber(),
      };
    }

    best.status = 'hit';
    return this.applyHit({ colId: best.colId, iteration: best.iteration });
  }

  public recordOnset(compensatedOnsetMs: number, recentMidi: number | null): MatchUpdateResult {
    return this.applyHit(matchOnsetToPalmMuteTarget(this.targets, compensatedOnsetMs, recentMidi));
  }

  public advanceCursor(iteration: number, nowMs: number): MatchUpdateResult {
    let changed = false;

    if (iteration !== this.activeIteration) {
      this.activeIteration = iteration;
      for (const iter of this.mapsByIteration.keys()) {
        if (iter < iteration) {
          this.mapsByIteration.delete(iter);
        }
      }
      changed = true;
    }

    const expired = collectExpiredMisses(this.targets, nowMs);
    for (const miss of expired) {
      if (miss.iteration < this.activeIteration) continue;
      const iterMap = this.ensureIterationMap(miss.iteration);
      if (!iterMap[miss.colId]) {
        iterMap[miss.colId] = 'miss';
        if (miss.iteration === this.activeIteration) {
          changed = true;
        }
      }
    }

    return {
      changed,
      visibleMap: this.getVisibleMap(),
      passNumber: this.getPassNumber(),
    };
  }

  private applyHit(matched: TargetMatchRef | null): MatchUpdateResult {
    if (!matched || matched.iteration < this.activeIteration) {
      return {
        changed: false,
        visibleMap: this.getVisibleMap(),
        passNumber: this.getPassNumber(),
      };
    }

    const iterMap = this.ensureIterationMap(matched.iteration);
    const alreadyHit = iterMap[matched.colId] === 'hit';
    iterMap[matched.colId] = 'hit';

    return {
      changed: !alreadyHit && matched.iteration === this.activeIteration,
      visibleMap: this.getVisibleMap(),
      passNumber: this.getPassNumber(),
    };
  }

  private ensureIterationMap(iteration: number): Record<string, NoteMatchStatus> {
    let map = this.mapsByIteration.get(iteration);
    if (!map) {
      map = {};
      this.mapsByIteration.set(iteration, map);
    }
    return map;
  }
}
