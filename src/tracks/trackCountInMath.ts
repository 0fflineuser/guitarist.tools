import type { EffectiveBeat } from './beatMapMath';

export interface CountInClick {
  readonly index: number;
  readonly beatInBar: number;
  readonly isAccent: boolean;
  readonly offsetSeconds: number;
}

export interface CountInPlan {
  readonly bpm: number;
  readonly beatsPerBar: number;
  readonly totalBeats: number;
  readonly beatDurationSec: number;
  readonly totalDurationSec: number;
  readonly clicks: readonly CountInClick[];
}

export interface CountInLiveState {
  readonly currentBeat: number;
  readonly beatsPerBar: number;
  readonly totalBeats: number;
  readonly beatsRemaining: number;
  readonly bpm: number;
}

export interface ScheduledLoopPass {
  readonly passNumber: number;
  readonly countInStartAt: number;
  readonly songStartAt: number;
  readonly songEndAt: number;
  readonly audioStartOffset: number;
}

export interface LoopPassPlaybackDisplay {
  readonly passNumber: number;
  readonly songTime: number;
  readonly countInState: CountInLiveState | null;
}

/**
 * Resolves the live UI state (active pass number, playhead position, and optional count-in beat)
 * for a sequence of scheduled loop passes that each begin with a tempo-locked count-in.
 */
export function resolveLoopPassDisplay(
  audioNow: number,
  passes: readonly ScheduledLoopPass[],
  plan: CountInPlan,
): LoopPassPlaybackDisplay | null {
  if (passes.length === 0) return null;

  for (const pass of passes) {
    if (audioNow < pass.songStartAt) {
      return {
        passNumber: pass.passNumber,
        songTime: pass.audioStartOffset,
        countInState: getCountInLiveState(audioNow, pass.countInStartAt, plan),
      };
    }
    if (audioNow < pass.songEndAt) {
      const elapsedInPass = Math.max(0, audioNow - pass.songStartAt);
      const maxAudioDur = Math.max(0, pass.songEndAt - pass.songStartAt);
      return {
        passNumber: pass.passNumber,
        songTime: pass.audioStartOffset + Math.min(maxAudioDur, elapsedInPass),
        countInState: null,
      };
    }
  }

  const last = passes[passes.length - 1]!;
  return {
    passNumber: last.passNumber,
    songTime: last.audioStartOffset + Math.max(0, last.songEndAt - last.songStartAt),
    countInState: null,
  };
}

const DEFAULT_COUNT_IN_BPM = 120;
const DEFAULT_BEATS_PER_BAR = 4;

/**
 * Resolves the exact tempo and meter at `startSongTime` and builds a sample-accurate
 * pre-roll click schedule so count-in beats transition seamlessly into beat 1 of playback.
 */
export function buildCountInPlan(
  effectiveBeats: readonly EffectiveBeat[],
  startSongTime: number,
  fallbackBpm?: number | null,
  fallbackBeatsPerBar?: number | null,
  countInBars = 1,
): CountInPlan | null {
  if (countInBars <= 0) return null;

  let resolvedBpm = fallbackBpm && fallbackBpm > 0 ? fallbackBpm : DEFAULT_COUNT_IN_BPM;
  let resolvedBeatsPerBar =
    fallbackBeatsPerBar && fallbackBeatsPerBar >= 2 ? fallbackBeatsPerBar : DEFAULT_BEATS_PER_BAR;

  if (effectiveBeats.length > 0) {
    // Pick the beat closest to (or immediately following) the playback start position
    let match = effectiveBeats[0]!;
    let bestDist = Math.abs(match.time - startSongTime);
    for (const beat of effectiveBeats) {
      const dist = Math.abs(beat.time - startSongTime);
      if (dist < bestDist) {
        bestDist = dist;
        match = beat;
      }
      if (beat.time > startSongTime + 2) break;
    }
    if (match.localBpm > 0) resolvedBpm = match.localBpm;
    if (match.beatsPerBar >= 2) resolvedBeatsPerBar = match.beatsPerBar;
  }

  const bpm = Math.max(40, Math.min(260, resolvedBpm));
  const beatsPerBar = Math.max(2, Math.min(7, Math.round(resolvedBeatsPerBar)));
  const beatDurationSec = 60 / bpm;
  const totalBeats = beatsPerBar * countInBars;
  const totalDurationSec = totalBeats * beatDurationSec;

  const clicks: CountInClick[] = [];
  for (let i = 0; i < totalBeats; i++) {
    const beatInBar = (i % beatsPerBar) + 1;
    clicks.push({
      index: i,
      beatInBar,
      isAccent: beatInBar === 1,
      offsetSeconds: i * beatDurationSec,
    });
  }

  return {
    bpm,
    beatsPerBar,
    totalBeats,
    beatDurationSec,
    totalDurationSec,
    clicks,
  };
}

/** Computes the active visual beat number during a scheduled count-in, or null once song playback starts. */
export function getCountInLiveState(
  audioNow: number,
  countInStartAudioTime: number,
  plan: CountInPlan,
): CountInLiveState | null {
  const songStartAudioTime = countInStartAudioTime + plan.totalDurationSec;
  if (audioNow >= songStartAudioTime) return null;

  const elapsed = Math.max(0, audioNow - countInStartAudioTime);
  const beatIndex = Math.min(plan.totalBeats - 1, Math.floor(elapsed / plan.beatDurationSec));
  const currentBeat = (beatIndex % plan.beatsPerBar) + 1;
  return {
    currentBeat,
    beatsPerBar: plan.beatsPerBar,
    totalBeats: plan.totalBeats,
    beatsRemaining: plan.totalBeats - beatIndex,
    bpm: Math.round(plan.bpm),
  };
}
