export type MixBalanceStatus = 'balanced' | 'guitar-loud' | 'guitar-quiet';

export interface LoudnessBalanceRecommendation {
  readonly status: MixBalanceStatus;
  readonly currentDiffDb: number;
  readonly targetLeadDb: number;
  readonly guitarDbfs: number;
  readonly backingDbfs: number;
  readonly recommendedGuitarGain: number;
  readonly recommendedBackingGain: number;
  readonly guitarSamples: number;
  readonly backingSamples: number;
  readonly summary: string;
}

export const ACTIVE_SIGNAL_RMS_FLOOR = 0.008; // ~ -42 dBFS
export const TARGET_GUITAR_LEAD_DB = 1.5; // Guitar sits ~1.5 dB forward of backing mix in play-along videos
export const BALANCED_TOLERANCE_DB = 2.2;
const TARGET_BACKING_RECORDED_RMS = 0.18; // ~ -14.9 dBFS healthy headroom before safety limiter
const MIN_GAIN = 0.08;
const MAX_GAIN = 1.5;
const GAIN_STEP = 0.02;

export function rmsToDbfs(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 1e-6) return -60;
  return Math.max(-60, Math.min(0, 20 * Math.log10(rms)));
}

function snapGain(raw: number, min = MIN_GAIN, max = MAX_GAIN): number {
  const clamped = Math.max(min, Math.min(max, raw));
  return Math.round(clamped / GAIN_STEP) * GAIN_STEP;
}

/**
 * Returns the p-th percentile (0..1) of active RMS samples above the silence floor.
 * Using the 75th percentile focuses on sustained riff/chorus loudness rather than pauses or decay tails.
 */
export function computeActivePercentileRms(
  samples: readonly number[],
  percentile = 0.75,
): number {
  const active = samples.filter((v) => Number.isFinite(v) && v >= ACTIVE_SIGNAL_RMS_FLOOR);
  if (active.length === 0) return 0;
  active.sort((a, b) => a - b);
  const idx = Math.min(active.length - 1, Math.max(0, Math.floor((active.length - 1) * percentile)));
  return active[idx]!;
}

/**
 * Computes an informed Recorded Guitar + Recorded Track slider recommendation from observed
 * pre-fader RMS loudness on both channels without requiring headphone guitar monitoring.
 */
export function computeBalancedRecordingGains(params: {
  readonly rawGuitarRms: number;
  readonly rawBackingRms: number;
  readonly currentGuitarGain: number;
  readonly currentBackingGain: number;
  readonly guitarSamples?: number;
  readonly backingSamples?: number;
  readonly targetLeadDb?: number;
}): LoudnessBalanceRecommendation | null {
  const {
    rawGuitarRms,
    rawBackingRms,
    currentGuitarGain,
    currentBackingGain,
    guitarSamples = 1,
    backingSamples = 1,
    targetLeadDb = TARGET_GUITAR_LEAD_DB,
  } = params;

  if (rawGuitarRms < ACTIVE_SIGNAL_RMS_FLOOR || rawBackingRms < ACTIVE_SIGNAL_RMS_FLOOR) {
    return null;
  }

  const safeCurGuitarGain = Math.max(0.01, currentGuitarGain);
  const safeCurBackingGain = Math.max(0.01, currentBackingGain);
  const currentGuitarRms = rawGuitarRms * safeCurGuitarGain;
  const currentBackingRms = rawBackingRms * safeCurBackingGain;
  const guitarDbfs = Math.round(rmsToDbfs(currentGuitarRms) * 10) / 10;
  const backingDbfs = Math.round(rmsToDbfs(currentBackingRms) * 10) / 10;
  const currentDiffDb = Math.round((guitarDbfs - backingDbfs) * 10) / 10;

  const desiredRatio = Math.pow(10, targetLeadDb / 20);

  // Keep recorded backing loudness in a healthy pocket (-18 to -11 dBFS) before matching guitar to it.
  const idealBackingGain =
    currentBackingRms < 0.11 || currentBackingRms > 0.34
      ? TARGET_BACKING_RECORDED_RMS / rawBackingRms
      : currentBackingGain;
  let recommendedBackingGain = snapGain(idealBackingGain, 0.5, MAX_GAIN);

  let rawIdealGuitarGain = (rawBackingRms * recommendedBackingGain * desiredRatio) / rawGuitarRms;

  // If guitar is very quiet and would exceed 150%, pull backing down slightly so the relative mix stays balanced.
  if (rawIdealGuitarGain > MAX_GAIN) {
    const scaleDown = MAX_GAIN / rawIdealGuitarGain;
    recommendedBackingGain = snapGain(recommendedBackingGain * scaleDown, 0.35, MAX_GAIN);
    rawIdealGuitarGain = (rawBackingRms * recommendedBackingGain * desiredRatio) / rawGuitarRms;
  }

  // If guitar is blazing hot and even 8% is too loud, nudge backing up toward 150% for more headroom.
  if (rawIdealGuitarGain < MIN_GAIN && recommendedBackingGain < MAX_GAIN) {
    recommendedBackingGain = snapGain(
      Math.min(MAX_GAIN, recommendedBackingGain * (MIN_GAIN / rawIdealGuitarGain)),
      0.5,
      MAX_GAIN,
    );
    rawIdealGuitarGain = (rawBackingRms * recommendedBackingGain * desiredRatio) / rawGuitarRms;
  }

  const recommendedGuitarGain = snapGain(rawIdealGuitarGain, MIN_GAIN, MAX_GAIN);
  const offsetFromTarget = currentDiffDb - targetLeadDb;

  let status: MixBalanceStatus = 'balanced';
  let summary: string;
  if (offsetFromTarget > BALANCED_TOLERANCE_DB) {
    status = 'guitar-loud';
    summary = `Guitar is +${currentDiffDb.toFixed(1)} dB louder than track`;
  } else if (offsetFromTarget < -BALANCED_TOLERANCE_DB) {
    status = 'guitar-quiet';
    summary = `Guitar is ${currentDiffDb.toFixed(1)} dB quieter than track`;
  } else {
    summary = `Mix looks balanced (${currentDiffDb >= 0 ? '+' : ''}${currentDiffDb.toFixed(1)} dB)`;
  }

  return {
    status,
    currentDiffDb,
    targetLeadDb,
    guitarDbfs,
    backingDbfs,
    recommendedGuitarGain: Number(recommendedGuitarGain.toFixed(2)),
    recommendedBackingGain: Number(recommendedBackingGain.toFixed(2)),
    guitarSamples,
    backingSamples,
    summary,
  };
}

/**
 * Rolling observer that accumulates active pre-fader RMS loudness from both the live guitar
 * input and the backing track mix to estimate balanced recording gains without headphone monitoring.
 */
export class RecordingLoudnessObserver {
  private readonly maxSamples: number;
  private readonly minActiveSamples: number;
  private guitarRmsHistory: number[] = [];
  private backingRmsHistory: number[] = [];

  constructor(maxSamples = 80, minActiveSamples = 14) {
    this.maxSamples = maxSamples;
    this.minActiveSamples = minActiveSamples;
  }

  public push(rawGuitarRms: number, rawBackingRms: number): void {
    if (Number.isFinite(rawGuitarRms) && rawGuitarRms >= ACTIVE_SIGNAL_RMS_FLOOR) {
      this.guitarRmsHistory.push(rawGuitarRms);
      if (this.guitarRmsHistory.length > this.maxSamples) {
        this.guitarRmsHistory.shift();
      }
    }
    if (Number.isFinite(rawBackingRms) && rawBackingRms >= ACTIVE_SIGNAL_RMS_FLOOR) {
      this.backingRmsHistory.push(rawBackingRms);
      if (this.backingRmsHistory.length > this.maxSamples) {
        this.backingRmsHistory.shift();
      }
    }
  }

  public get sampleCounts(): { readonly guitar: number; readonly backing: number } {
    return {
      guitar: this.guitarRmsHistory.length,
      backing: this.backingRmsHistory.length,
    };
  }

  public evaluate(
    currentGuitarGain: number,
    currentBackingGain: number,
  ): LoudnessBalanceRecommendation | null {
    if (
      this.guitarRmsHistory.length < this.minActiveSamples ||
      this.backingRmsHistory.length < this.minActiveSamples
    ) {
      return null;
    }
    const rawGuitarRms = computeActivePercentileRms(this.guitarRmsHistory, 0.75);
    const rawBackingRms = computeActivePercentileRms(this.backingRmsHistory, 0.75);
    return computeBalancedRecordingGains({
      rawGuitarRms,
      rawBackingRms,
      currentGuitarGain,
      currentBackingGain,
      guitarSamples: this.guitarRmsHistory.length,
      backingSamples: this.backingRmsHistory.length,
    });
  }

  public reset(): void {
    this.guitarRmsHistory = [];
    this.backingRmsHistory = [];
  }
}
