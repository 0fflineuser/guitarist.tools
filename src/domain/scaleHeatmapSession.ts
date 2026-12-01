import type { ScaleType } from './types';
import { buildScaleHeatmapSnapshot, type ScaleHeatmapSnapshot } from './scaleHeatmap';

const SILENCE_RETRIGGER_MS = 150;
const ONSET_WINDOW_MS = 140;
const SAME_NOTE_MIN_GAP_MS = 95;

// Acoustic articulation & slide-rejection thresholds (time-based so 100 Hz CoreAudio & 60 Hz Web Audio match)
const PICKED_CONFIRM_FRAMES = 2;
const PICKED_CONFIRM_MS = 35;
const LEGATO_CONFIRM_FRAMES = 3;
const LEGATO_CONFIRM_MS = 65;
const SLIDE_STEP_CONFIRM_FRAMES = 4;
const SLIDE_STEP_CONFIRM_MS = 105;
const PICKED_MAX_CENTS_DEV = 38;
const LEGATO_MAX_CENTS_DEV = 34;
const MAX_SETTLE_DRIFT_SEMITONES = 0.34;

function frequencyToContinuousMidi(frequencyHz: number): number {
  return 69 + 12 * Math.log2(frequencyHz / 440);
}

function centsOffsetFromMidi(continuousMidi: number, midiNote: number): number {
  return (continuousMidi - midiNote) * 100;
}

/**
 * Real-time note-event counter for Free Play Scale Heatmap sessions.
 * Debounces continuous pitch frames into musical note attacks (pitch transitions,
 * silence re-articulations, or explicit pick onsets) while filtering out brief
 * slide-over passing frets and continuous bend/glissando transients.
 */
export class ScaleHeatmapSession {
  private countsByMidi: Record<number, number> = {};
  private lastSampleAtMs = -Infinity;
  private activeMidi: number | null = null;
  private candidateMidi: number | null = null;
  private candidatePrevMidi: number | null = null;
  private candidateFrames = 0;
  private candidateSettledFrames = 0;
  private candidateStartedFromAttack = false;
  private settledStartAtMs = -Infinity;
  private settledStartMidiFloat: number | null = null;
  private lastCountedAtMs = -Infinity;
  private pendingOnsetAtMs = -Infinity;

  public reset(): void {
    this.countsByMidi = {};
    this.lastSampleAtMs = -Infinity;
    this.activeMidi = null;
    this.candidateMidi = null;
    this.candidatePrevMidi = null;
    this.candidateFrames = 0;
    this.candidateSettledFrames = 0;
    this.candidateStartedFromAttack = false;
    this.settledStartAtMs = -Infinity;
    this.settledStartMidiFloat = null;
    this.lastCountedAtMs = -Infinity;
    this.pendingOnsetAtMs = -Infinity;
  }

  public recordOnset(atMs: number): void {
    this.pendingOnsetAtMs = atMs;
  }

  private resetSettleWindow(): void {
    this.candidateSettledFrames = 0;
    this.settledStartAtMs = -Infinity;
    this.settledStartMidiFloat = null;
  }

  private isChromaticSlideStep(midiNote: number): boolean {
    if (this.candidateStartedFromAttack) return false;
    const fromPrev =
      this.candidatePrevMidi !== null && Math.abs(midiNote - this.candidatePrevMidi) === 1;
    const fromActive = this.activeMidi !== null && Math.abs(midiNote - this.activeMidi) === 1;
    return fromPrev || fromActive;
  }

  private updateSettleWindow(
    midiNote: number,
    atMs: number,
    frequencyHz: number | undefined,
    maxCentsDev: number,
  ): boolean {
    if (frequencyHz === undefined || frequencyHz <= 0) {
      if (this.candidateSettledFrames === 0) {
        this.settledStartAtMs = atMs;
      }
      this.candidateSettledFrames++;
      return true;
    }

    const continuousMidi = frequencyToContinuousMidi(frequencyHz);
    if (Math.abs(centsOffsetFromMidi(continuousMidi, midiNote)) > maxCentsDev) {
      this.resetSettleWindow();
      return false;
    }

    if (
      this.settledStartMidiFloat === null ||
      Math.abs(continuousMidi - this.settledStartMidiFloat) > MAX_SETTLE_DRIFT_SEMITONES
    ) {
      this.settledStartAtMs = atMs;
      this.settledStartMidiFloat = continuousMidi;
      this.candidateSettledFrames = 1;
      return true;
    }

    this.candidateSettledFrames++;
    return true;
  }

  private commitNote(midiNote: number, atMs: number): boolean {
    this.activeMidi = midiNote;
    this.lastCountedAtMs = atMs;
    this.pendingOnsetAtMs = -Infinity;
    this.countsByMidi[midiNote] = (this.countsByMidi[midiNote] ?? 0) + 1;
    return true;
  }

  private resolveThresholds(midiNote: number): { minFrames: number; minDwellMs: number } {
    if (this.candidateStartedFromAttack) {
      return { minFrames: PICKED_CONFIRM_FRAMES, minDwellMs: PICKED_CONFIRM_MS };
    }
    if (this.isChromaticSlideStep(midiNote)) {
      return { minFrames: SLIDE_STEP_CONFIRM_FRAMES, minDwellMs: SLIDE_STEP_CONFIRM_MS };
    }
    return { minFrames: LEGATO_CONFIRM_FRAMES, minDwellMs: LEGATO_CONFIRM_MS };
  }

  /**
   * Processes one live pitch sample. Returns `true` when a new distinct note hit was recorded.
   * Pass `frequencyHz` when available so gliding bends and slide transients are rejected accurately.
   */
  public recordPitchSample(midiNote: number, atMs: number, frequencyHz?: number): boolean {
    const hadSilenceGap = atMs - this.lastSampleAtMs >= SILENCE_RETRIGGER_MS;
    this.lastSampleAtMs = atMs;

    if (hadSilenceGap) {
      this.activeMidi = null;
      this.candidateMidi = null;
      this.candidatePrevMidi = null;
      this.candidateFrames = 0;
      this.candidateStartedFromAttack = false;
      this.resetSettleWindow();
    }

    const hasPendingOnset = atMs - this.pendingOnsetAtMs <= ONSET_WINDOW_MS;
    const hasFreshOnset = hasPendingOnset && atMs - this.lastCountedAtMs >= SAME_NOTE_MIN_GAP_MS;

    if (this.candidateMidi !== midiNote) {
      this.candidatePrevMidi = this.candidateMidi ?? this.activeMidi;
      this.candidateMidi = midiNote;
      this.candidateFrames = 1;
      this.candidateStartedFromAttack = hadSilenceGap || this.activeMidi === null || hasPendingOnset;
      this.resetSettleWindow();
    } else {
      this.candidateFrames++;
      if (hasPendingOnset) {
        this.candidateStartedFromAttack = true;
      }
    }

    const maxCentsDev = this.candidateStartedFromAttack ? PICKED_MAX_CENTS_DEV : LEGATO_MAX_CENTS_DEV;
    if (!this.updateSettleWindow(midiNote, atMs, frequencyHz, maxCentsDev)) {
      return false;
    }

    if (this.activeMidi === midiNote) {
      return hasFreshOnset ? this.commitNote(midiNote, atMs) : false;
    }

    const { minFrames, minDwellMs } = this.resolveThresholds(midiNote);
    const settledDwellMs = atMs - this.settledStartAtMs;
    if (
      this.candidateFrames < minFrames ||
      this.candidateSettledFrames < minFrames ||
      settledDwellMs < minDwellMs
    ) {
      return false;
    }

    return this.commitNote(midiNote, atMs);
  }

  public getCountsByMidi(): Readonly<Record<number, number>> {
    return { ...this.countsByMidi };
  }

  public getSnapshot(keyIndex: number, scaleType: ScaleType, includeBluesNote = false): ScaleHeatmapSnapshot {
    return buildScaleHeatmapSnapshot(this.countsByMidi, keyIndex, scaleType, includeBluesNote);
  }
}
