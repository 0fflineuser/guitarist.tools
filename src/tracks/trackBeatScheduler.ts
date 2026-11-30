import { triggerMetronomeClick } from '../audio/clickSynth';
import { buildScheduledClickEvents, type EffectiveBeat } from './beatMapMath';
import { splitElapsedWindowForLoop, type TrackLoopRange } from './trackLoopMath';
import type { SmartMetronomeSettings } from './types';

const SCHEDULE_AHEAD_SEC = 0.12;
const LOOKAHEAD_MS = 25;

/**
 * Sample-accurate lookahead metronome scheduler locked to the multi-track stem AudioContext.
 * Supports variable tempo, changing meters, interpolated subdivisions, seamless hardware-synced
 * section looping, and live setting edits without interrupting stem playback.
 */
export class TrackBeatScheduler {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private timerId: number | null = null;
  private startAtAudioTime = 0;
  private startSongOffset = 0;
  private scheduledUntilElapsed = 0;
  private activeLoopRange: TrackLoopRange | null = null;
  private maxSongEndTime: number | null = null;
  private isRunning = false;

  private effectiveBeats: readonly EffectiveBeat[] = [];
  private settings: SmartMetronomeSettings;

  constructor(initialSettings: SmartMetronomeSettings) {
    this.settings = initialSettings;
  }

  public setEffectiveBeats(beats: readonly EffectiveBeat[]): void {
    this.effectiveBeats = beats;
    if (this.isRunning && this.ctx) {
      this.scheduledUntilElapsed = Math.max(0, this.ctx.currentTime - this.startAtAudioTime);
    }
  }

  public updateSettings(next: SmartMetronomeSettings): void {
    const wasEnabled = this.settings.enabled;
    this.settings = next;
    if (this.gainNode && this.ctx) {
      const target = next.enabled ? next.volume : 0;
      this.gainNode.gain.setTargetAtTime(target, this.ctx.currentTime, 0.01);
    }
    if (this.isRunning && this.ctx && !wasEnabled && next.enabled) {
      this.scheduledUntilElapsed = Math.max(0, this.ctx.currentTime - this.startAtAudioTime);
    }
  }

  public start(
    ctx: AudioContext,
    startAtAudioTime: number,
    startSongOffset: number,
    loopRange: TrackLoopRange | null = null,
    maxSongEndTime: number | null = null,
  ): void {
    this.stop();
    this.ctx = ctx;
    this.startAtAudioTime = startAtAudioTime;
    this.startSongOffset = startSongOffset;
    this.activeLoopRange = loopRange;
    this.maxSongEndTime = maxSongEndTime;
    this.scheduledUntilElapsed = -0.001;
    this.isRunning = true;

    const gainNode = ctx.createGain();
    gainNode.gain.value = this.settings.enabled ? this.settings.volume : 0;

    // Gentle peak limiter lets the user boost metronome volume up to 200% over loud mixes without digital clipping.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.04;

    gainNode.connect(limiter);
    limiter.connect(ctx.destination);
    this.gainNode = gainNode;
    this.limiterNode = limiter;

    this.scheduleWindow();
    this.timerId = window.setInterval(() => this.scheduleWindow(), LOOKAHEAD_MS);
  }

  public stop(): void {
    this.isRunning = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // Already disconnected during AudioContext teardown.
      }
      this.gainNode = null;
    }
    if (this.limiterNode) {
      try {
        this.limiterNode.disconnect();
      } catch {
        // Already disconnected during AudioContext teardown.
      }
      this.limiterNode = null;
    }
    this.ctx = null;
  }

  private scheduleWindow(): void {
    if (!this.isRunning || !this.ctx || !this.gainNode) return;
    if (this.ctx.currentTime + SCHEDULE_AHEAD_SEC < this.startAtAudioTime) return;

    const nowElapsed = Math.max(0, this.ctx.currentTime - this.startAtAudioTime);
    const horizonElapsed = nowElapsed + SCHEDULE_AHEAD_SEC;
    if (horizonElapsed <= this.scheduledUntilElapsed) return;

    if (!this.settings.enabled || this.settings.volume <= 0 || this.effectiveBeats.length === 0) {
      this.scheduledUntilElapsed = Math.max(nowElapsed, this.scheduledUntilElapsed);
      return;
    }

    const windowStart = Math.max(this.scheduledUntilElapsed, nowElapsed - 0.005);
    const slices = splitElapsedWindowForLoop(
      this.startSongOffset,
      windowStart,
      horizonElapsed,
      this.activeLoopRange,
    );

    for (const slice of slices) {
      const clampedSliceEnd =
        this.maxSongEndTime !== null ? Math.min(slice.songEnd, this.maxSongEndTime) : slice.songEnd;
      if (clampedSliceEnd <= slice.songStart + 1e-6) continue;
      const events = buildScheduledClickEvents(
        this.effectiveBeats,
        this.settings.subdivision,
        slice.songStart,
        clampedSliceEnd,
      );
      for (const event of events) {
        const eventElapsed = slice.audioElapsedStart + (event.time - slice.songStart);
        const audioTime = this.startAtAudioTime + eventElapsed;
        if (audioTime < this.ctx.currentTime - 0.005) continue;

        const isAccent = this.settings.accentDownbeat && event.isAccent;
        const relativeGain = isAccent ? 1.0 : event.isBeat ? 0.78 : 0.38;
        triggerMetronomeClick(
          this.ctx,
          this.gainNode,
          Math.max(audioTime, this.ctx.currentTime),
          relativeGain,
          this.settings.soundType,
          isAccent,
          event.isBeat,
        );
      }
    }

    this.scheduledUntilElapsed = horizonElapsed;
  }
}
