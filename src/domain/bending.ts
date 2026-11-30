import { NOTES } from './music';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from './tuning';

export type BendMode = 'regular' | 'unison';

export type BendIntervalId = 'quarter' | 'half' | 'full' | 'one-half' | 'two-step';

export type BendPrecisionId = 'standard' | 'studio';

export interface BendIntervalSpec {
  id: BendIntervalId;
  label: string;
  shortLabel: string;
  cents: number;
  semitones: number;
  description: string;
  supportedInUnison: boolean;
  /** Minimum fret where this bend is physically comfortable on standard 9-46 strings. */
  minFret: number;
  maxFret: number;
}

export const BEND_INTERVALS: readonly BendIntervalSpec[] = [
  {
    id: 'quarter',
    label: '¼ Bend',
    shortLabel: '¼',
    cents: 50,
    semitones: 0.5,
    description: 'Blues micro-curl (+50¢) — minor-3rd nudge & vocal grit',
    supportedInUnison: false,
    minFret: 5,
    maxFret: 15,
  },
  {
    id: 'half',
    label: '½ Bend',
    shortLabel: '½',
    cents: 100,
    semitones: 1,
    description: 'Half-step (+100¢) — b5 → 5th, m3 → M3, tense blues/metal lead',
    supportedInUnison: true,
    minFret: 5,
    maxFret: 16,
  },
  {
    id: 'full',
    label: 'Full Bend',
    shortLabel: '1',
    cents: 200,
    semitones: 2,
    description: 'Whole-step (+200¢) — the essential rock, blues & metal bend',
    supportedInUnison: true,
    minFret: 7,
    maxFret: 17,
  },
  {
    id: 'one-half',
    label: '1½ Bend',
    shortLabel: '1½',
    cents: 300,
    semitones: 3,
    description: 'Minor-3rd screamer (+300¢) — Gilmour, Slash & thrash climaxes',
    supportedInUnison: true,
    minFret: 9,
    maxFret: 17,
  },
  {
    id: 'two-step',
    label: '2-Step Bend',
    shortLabel: '2',
    cents: 400,
    semitones: 4,
    description: 'Major-3rd giant bend (+400¢) — high-register expressive reach',
    supportedInUnison: false,
    minFret: 11,
    maxFret: 17,
  },
];

export const BEND_PRECISION_TOLERANCE_CENTS: Record<BendPrecisionId, number> = {
  standard: 15,
  studio: 8,
};

export interface BendPrompt {
  id: string;
  mode: BendMode;
  interval: BendIntervalSpec;
  /** 0 = high e, 1 = B, 2 = G, 3 = D */
  bendStringIndex: number;
  bendStringLabel: string;
  bendFret: number;
  baseMidi: number;
  baseNoteName: string;
  targetMidiExact: number;
  targetNoteName: string;
  targetCents: number;
  /** Present only in `'unison'` mode: stationary upper string fretted at exact target pitch. */
  anchorStringIndex?: number;
  anchorStringLabel?: string;
  anchorFret?: number;
}

export function getBendIntervalSpec(id: BendIntervalId): BendIntervalSpec {
  return BEND_INTERVALS.find((b) => b.id === id) ?? BEND_INTERVALS[2]!;
}

export function midiToFrequencyHz(midiExact: number): number {
  return 440 * Math.pow(2, (midiExact - 69) / 12);
}

export function formatExactMidiNote(midiExact: number): string {
  const nearest = Math.round(midiExact);
  const offsetCents = Math.round((midiExact - nearest) * 100);
  const name = `${NOTES[((nearest % 12) + 12) % 12] ?? ''}${Math.floor(nearest / 12) - 1}`;
  if (Math.abs(offsetCents) >= 25) {
    return `${name} ${offsetCents > 0 ? '+¼' : '−¼'}`;
  }
  return name;
}

/**
 * Generates a playable, musically authentic guitar bend prompt for either Regular or Unison mode.
 * `stringFilter`: `'all'` picks from idiomatic lead strings (e/B/G, plus D for half/full),
 * or pass `0 | 1 | 2 | 3` to focus on one specific bent string.
 */
export function createBendPrompt(opts: {
  mode: BendMode;
  intervalId: BendIntervalId | 'mix';
  stringFilter: 'all' | 0 | 1 | 2 | 3;
  tuning?: GuitarTuningConfig;
  previousId?: string;
  random?: () => number;
}): BendPrompt {
  const tuning = opts.tuning ?? DEFAULT_GUITAR_TUNING_CONFIG;
  const stringLabels = getTuningStringLabels(tuning);
  const rand = opts.random ?? Math.random;
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length) % arr.length]!;

  const allowedIntervals =
    opts.mode === 'unison'
      ? BEND_INTERVALS.filter((b) => b.supportedInUnison)
      : BEND_INTERVALS;

  const interval =
    opts.intervalId === 'mix'
      ? pick(allowedIntervals)
      : allowedIntervals.find((b) => b.id === opts.intervalId) ?? getBendIntervalSpec('full');

  // Unison bends bend a lower string (B=1, G=2, or D=3) up to the adjacent upper anchor string (e=0, B=1, or G=2)
  const candidateBendStrings: number[] =
    opts.mode === 'unison'
      ? opts.stringFilter === 'all' || opts.stringFilter === 0
        ? interval.semitones >= 3
          ? [1, 2]
          : [1, 2, 3]
        : [opts.stringFilter]
      : opts.stringFilter === 'all'
        ? interval.semitones >= 3
          ? [0, 1, 2]
          : [0, 1, 2, 3]
        : [opts.stringFilter];

  for (let attempt = 0; attempt < 16; attempt++) {
    const bendStringIndex = pick(candidateBendStrings);
    const bendStringRoot = tuning.midiNotes[bendStringIndex] ?? 55;

    if (opts.mode === 'unison') {
      const anchorStringIndex = Math.max(0, bendStringIndex - 1);
      const anchorRoot = tuning.midiNotes[anchorStringIndex] ?? 64;
      const stringGapSemitones = anchorRoot - bendStringRoot;
      const fretOffset = stringGapSemitones - Math.round(interval.semitones);
      const minAnchorFret = Math.max(5, interval.minFret - fretOffset);
      const maxAnchorFret = Math.min(15, interval.maxFret - fretOffset);
      const span = Math.max(1, maxAnchorFret - minAnchorFret + 1);
      const anchorFret = minAnchorFret + Math.floor(rand() * span);
      const bendFret = anchorFret + fretOffset;
      const baseMidi = bendStringRoot + bendFret;
      const targetMidiExact = anchorRoot + anchorFret;
      const id = `unison-${interval.id}-s${bendStringIndex}-f${bendFret}`;
      if (id === opts.previousId && attempt < 12) continue;

      return {
        id,
        mode: 'unison',
        interval,
        bendStringIndex,
        bendStringLabel: stringLabels[bendStringIndex] ?? 'G',
        bendFret,
        baseMidi,
        baseNoteName: formatExactMidiNote(baseMidi),
        targetMidiExact,
        targetNoteName: formatExactMidiNote(targetMidiExact),
        targetCents: interval.cents,
        anchorStringIndex,
        anchorStringLabel: stringLabels[anchorStringIndex] ?? 'B',
        anchorFret,
      };
    }

    const span = Math.max(1, interval.maxFret - interval.minFret + 1);
    const bendFret = interval.minFret + Math.floor(rand() * span);
    const baseMidi = bendStringRoot + bendFret;
    const targetMidiExact = baseMidi + interval.semitones;
    const id = `regular-${interval.id}-s${bendStringIndex}-f${bendFret}`;
    if (id === opts.previousId && attempt < 12) continue;

    return {
      id,
      mode: 'regular',
      interval,
      bendStringIndex,
      bendStringLabel: stringLabels[bendStringIndex] ?? 'G',
      bendFret,
      baseMidi,
      baseNoteName: formatExactMidiNote(baseMidi),
      targetMidiExact,
      targetNoteName: formatExactMidiNote(targetMidiExact),
      targetCents: interval.cents,
    };
  }

  // Deterministic fallback (3rd string fret 14 full bend)
  const fallbackInterval = getBendIntervalSpec('full');
  const fallbackBaseMidi = (tuning.midiNotes[2] ?? 55) + 14;
  return {
    id: 'regular-full-s2-f14',
    mode: opts.mode,
    interval: fallbackInterval,
    bendStringIndex: 2,
    bendStringLabel: stringLabels[2] ?? 'G',
    bendFret: 14,
    baseMidi: fallbackBaseMidi,
    baseNoteName: formatExactMidiNote(fallbackBaseMidi),
    targetMidiExact: fallbackBaseMidi + 2,
    targetNoteName: formatExactMidiNote(fallbackBaseMidi + 2),
    targetCents: 200,
    ...(opts.mode === 'unison'
      ? { anchorStringIndex: 1, anchorStringLabel: stringLabels[1] ?? 'B', anchorFret: 12 }
      : {}),
  };
}

export type BendLiveZone = 'idle' | 'below' | 'in-tune' | 'sharp' | 'locked';

export interface BendEvaluationSnapshot {
  zone: BendLiveZone;
  /** Cents above the unbent starting fret (0 = unbent, +200 = full bend). Null when silent/out-of-range. */
  centsAboveBase: number | null;
  /** Signed cents relative to the exact target pitch (negative = flat, positive = sharp). */
  centsError: number | null;
  /** 0..1 progress of holding the target pitch steadily in tune. */
  holdProgress: number;
  /** True on the exact tick a bend completes and locks in tune. */
  justLocked: boolean;
  /** True once the guitarist has started from below target (regular bend) or engaged the unison target. */
  sawBendRamp: boolean;
  /** Recorded cents error at lock moment (for stats). */
  lockedErrorCents: number | null;
}

const REGULAR_HOLD_MS = 260;
const UNISON_HOLD_MS = 340;
const GAP_RESET_MS = 220;

/**
 * Real-time intonation state machine for Regular & Unison guitar bends.
 * Measures exact fractional cents from live frequency, tracks smooth upward bend ramps,
 * and requires a steady in-tune hold so passing-through overshoots don't falsely lock.
 */
export class BendIntonationTracker {
  private prompt: BendPrompt;
  private toleranceCents: number;

  private sawBendRamp = false;
  private inZoneSinceMs: number | null = null;
  private lastSampleMs: number | null = null;
  private zoneErrors: number[] = [];
  private locked = false;
  private lockedErrorCents: number | null = null;

  constructor(prompt: BendPrompt, toleranceCents = 15) {
    this.prompt = prompt;
    this.toleranceCents = toleranceCents;
  }

  public setPrompt(prompt: BendPrompt, toleranceCents?: number): void {
    this.prompt = prompt;
    if (toleranceCents !== undefined) this.toleranceCents = toleranceCents;
    this.reset();
  }

  public setTolerance(toleranceCents: number): void {
    this.toleranceCents = toleranceCents;
  }

  public reset(): void {
    this.sawBendRamp = false;
    this.inZoneSinceMs = null;
    this.lastSampleMs = null;
    this.zoneErrors = [];
    this.locked = false;
    this.lockedErrorCents = null;
  }

  public update(frequencyHz: number, nowMs: number): BendEvaluationSnapshot {
    if (this.locked) {
      return {
        zone: 'locked',
        centsAboveBase: this.prompt.targetCents + (this.lockedErrorCents ?? 0),
        centsError: this.lockedErrorCents,
        holdProgress: 1,
        justLocked: false,
        sawBendRamp: true,
        lockedErrorCents: this.lockedErrorCents,
      };
    }

    if (!Number.isFinite(frequencyHz) || frequencyHz < 65 || frequencyHz > 1600) {
      if (this.lastSampleMs !== null && nowMs - this.lastSampleMs > GAP_RESET_MS) {
        this.inZoneSinceMs = null;
        this.zoneErrors = [];
      }
      return {
        zone: 'idle',
        centsAboveBase: null,
        centsError: null,
        holdProgress: 0,
        justLocked: false,
        sawBendRamp: this.sawBendRamp,
        lockedErrorCents: null,
      };
    }

    const baseHz = midiToFrequencyHz(this.prompt.baseMidi);
    const centsAboveBase = 1200 * Math.log2(frequencyHz / baseHz);
    const minTrackableCents = -75;
    const maxTrackableCents = this.prompt.targetCents + 140;

    if (centsAboveBase < minTrackableCents || centsAboveBase > maxTrackableCents) {
      this.inZoneSinceMs = null;
      this.zoneErrors = [];
      return {
        zone: 'idle',
        centsAboveBase: null,
        centsError: null,
        holdProgress: 0,
        justLocked: false,
        sawBendRamp: this.sawBendRamp,
        lockedErrorCents: null,
      };
    }

    this.lastSampleMs = nowMs;
    const centsError = centsAboveBase - this.prompt.targetCents;

    // For regular bends, require starting below the target pitch so fretting the target note doesn't bypass the bend.
    // For unison bends, the stationary anchor string rings at target pitch simultaneously, so direct unison lock is valid.
    if (this.prompt.mode === 'unison') {
      this.sawBendRamp = true;
    } else if (centsAboveBase < this.prompt.targetCents - Math.max(22, this.toleranceCents + 8)) {
      this.sawBendRamp = true;
    }

    const inTune = Math.abs(centsError) <= this.toleranceCents;
    const holdRequiredMs = this.prompt.mode === 'unison' ? UNISON_HOLD_MS : REGULAR_HOLD_MS;

    if (inTune && this.sawBendRamp) {
      if (this.inZoneSinceMs === null) {
        this.inZoneSinceMs = nowMs;
        this.zoneErrors = [];
      }
      this.zoneErrors.push(centsError);

      // In unison mode, ensure pitch has settled (minimal beat-wobble spread) before locking
      const elapsed = nowMs - this.inZoneSinceMs;
      const holdProgress = Math.max(0, Math.min(1, elapsed / holdRequiredMs));

      if (elapsed >= holdRequiredMs) {
        const avgError =
          this.zoneErrors.reduce((sum, e) => sum + e, 0) / Math.max(1, this.zoneErrors.length);
        const roundedErr = Math.round(avgError * 10) / 10;
        this.locked = true;
        this.lockedErrorCents = roundedErr;
        return {
          zone: 'locked',
          centsAboveBase,
          centsError: roundedErr,
          holdProgress: 1,
          justLocked: true,
          sawBendRamp: true,
          lockedErrorCents: roundedErr,
        };
      }

      return {
        zone: 'in-tune',
        centsAboveBase,
        centsError,
        holdProgress,
        justLocked: false,
        sawBendRamp: this.sawBendRamp,
        lockedErrorCents: null,
      };
    }

    // Left the target band before holding long enough
    this.inZoneSinceMs = null;
    this.zoneErrors = [];

    return {
      zone: centsError > this.toleranceCents ? 'sharp' : 'below',
      centsAboveBase,
      centsError,
      holdProgress: 0,
      justLocked: false,
      sawBendRamp: this.sawBendRamp,
      lockedErrorCents: null,
    };
  }
}
