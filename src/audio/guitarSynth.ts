import type { TabBar, TabColumn, TabNote } from '../domain/tabModel';
import { createDefaultPedalboard, type PedalboardConfig } from '../domain/pedalboard';
import { getSharedAudioContext } from './audioContext';
import { PedalboardAudioChain, synthesizeGuitarPluckBuffer } from './pedalboardGraph';

export interface TabPos {
  bar: number;
  step: number;
}

export interface TabLoopRange {
  startBar: number;
  startStep: number;
  endBar: number;
  endStep: number;
}

export function compareTabPos(a: TabPos, b: TabPos): number {
  if (a.bar !== b.bar) return a.bar - b.bar;
  return a.step - b.step;
}

export function normalizeLoopRange(a: TabPos, b: TabPos): TabLoopRange {
  if (compareTabPos(a, b) <= 0) {
    return { startBar: a.bar, startStep: a.step, endBar: b.bar, endStep: b.step };
  }
  return { startBar: b.bar, startStep: b.step, endBar: a.bar, endStep: a.step };
}

export function isPosInLoopRange(pos: TabPos, range: TabLoopRange): boolean {
  return (
    compareTabPos(pos, { bar: range.startBar, step: range.startStep }) >= 0 &&
    compareTabPos(pos, { bar: range.endBar, step: range.endStep }) <= 0
  );
}

/**
 * Lookahead Web Audio Guitar Tab Playback Engine powered by concert-pitched electric guitar DI
 * synthesis, Neural Amp Modeler (NAM WASM) + real `.wav` Cab IRs, and note-to-note drag looping.
 */
export class TabPlaybackEngine {
  private ctx: AudioContext | null = null;
  private chain: PedalboardAudioChain | null = null;
  private pluckCache = new Map<string, AudioBuffer>();
  private lastBoardSig = '';

  private bars: TabBar[] = [];
  private baseBpm = 120;
  private speedRatio = 1.0;
  private pedalboard: PedalboardConfig = createDefaultPedalboard();
  private volume = 0.82;
  private clickEnabled = true;
  private loopEnabled = false;
  private loopRange: TabLoopRange | null = null;

  private isPlaying = false;
  private startSessionId = 0;
  private curBar = 0;
  private curStep = 0;
  private nextStepTime = 0;
  private timerId: number | null = null;
  private uiTimers = new Set<number>();

  public onCursor: ((barIndex: number, stepInBar: number, column: TabColumn) => void) | null = null;
  public onColumnScheduled: ((column: TabColumn, expectedOutputAtMs: number) => void) | null = null;
  public onEnded: (() => void) | null = null;
  public onNamStatus: ((status: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string }) => void) | null = null;

  public configure(opts: {
    bars: TabBar[];
    baseBpm: number;
    speedRatio: number;
    pedalboard: PedalboardConfig;
    volume: number;
    clickEnabled: boolean;
    loopEnabled: boolean;
    loopRange: TabLoopRange | null;
  }): void {
    this.bars = opts.bars;
    this.baseBpm = Math.max(30, Math.min(280, opts.baseBpm));
    this.speedRatio = Math.max(0.25, Math.min(1.5, opts.speedRatio));
    this.pedalboard = opts.pedalboard;
    this.volume = Math.max(0, Math.min(1, opts.volume));
    this.clickEnabled = opts.clickEnabled;
    this.loopEnabled = opts.loopEnabled;
    this.loopRange = opts.loopRange ? this.clampLoopRange(opts.loopRange) : null;
    this.syncPedalboardAudio();
  }

  private clampLoopRange(range: TabLoopRange): TabLoopRange | null {
    if (this.bars.length === 0) return null;
    const maxBar = this.bars.length - 1;
    const startBar = Math.max(0, Math.min(maxBar, range.startBar));
    const endBar = Math.max(0, Math.min(maxBar, range.endBar));
    const startMaxStep = Math.max(0, (this.bars[startBar]?.stepsPerBar ?? 8) - 1);
    const endMaxStep = Math.max(0, (this.bars[endBar]?.stepsPerBar ?? 8) - 1);
    return normalizeLoopRange(
      { bar: startBar, step: Math.max(0, Math.min(startMaxStep, range.startStep)) },
      { bar: endBar, step: Math.max(0, Math.min(endMaxStep, range.endStep)) },
    );
  }

  public start(fromPos?: TabPos): void {
    if (this.bars.length === 0) return;
    this.stop();
    const session = ++this.startSessionId;
    this.ensureAudioGraph();
    if (!this.ctx || !this.chain) return;

    void (async () => {
      if (this.ctx?.state === 'suspended') {
        await this.ctx.resume();
      }
      await this.chain?.waitUntilReady();
      if (session !== this.startSessionId || !this.ctx) return;

      const startPos: TabPos =
        fromPos ??
        (this.loopEnabled && this.loopRange
          ? { bar: this.loopRange.startBar, step: this.loopRange.startStep }
          : { bar: 0, step: 0 });

      const clampedBar = Math.max(0, Math.min(this.bars.length - 1, startPos.bar));
      const maxStep = Math.max(0, (this.bars[clampedBar]?.stepsPerBar ?? 8) - 1);
      this.curBar = clampedBar;
      this.curStep = Math.max(0, Math.min(maxStep, startPos.step));
      this.isPlaying = true;
      this.nextStepTime = this.ctx.currentTime + 0.05;
      this.scheduleLoop();
    })();
  }

  public stop(): void {
    this.startSessionId++;
    this.isPlaying = false;
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.uiTimers.forEach((id) => window.clearTimeout(id));
    this.uiTimers.clear();
  }

  public dispose(): void {
    this.stop();
    this.chain?.dispose();
    this.chain = null;
    this.pluckCache.clear();
  }

  public previewNote(note: TabNote): void {
    this.ensureAudioGraph();
    if (!this.ctx || !this.chain) return;
    void (async () => {
      if (this.ctx?.state === 'suspended') await this.ctx.resume();
      await this.chain?.waitUntilReady();
      if (!this.ctx) return;
      this.pluckMidi(note.midiNote, this.ctx.currentTime + 0.015, 1.15, note.technique);
    })();
  }

  /** Strums a realistic open E-minor guitar chord to audition clean & ambient NAM rigs live. */
  public auditionCleanChord(): void {
    this.ensureAudioGraph();
    if (!this.ctx || !this.chain) return;
    void (async () => {
      if (this.ctx?.state === 'suspended') await this.ctx.resume();
      await this.chain?.waitUntilReady();
      if (!this.ctx) return;
      const t0 = this.ctx.currentTime + 0.02;
      const emStrings = [40, 47, 52, 55, 59, 64]; // E2, B2, E3, G3, B3, E4
      emStrings.forEach((midi, idx) => {
        this.pluckMidi(midi, t0 + idx * 0.028, 1.65);
      });
    })();
  }

  /** Plays a short metal power-chord gallop riff to audition NAM high-gain amp & cab tightness. */
  public auditionMetalRiff(): void {
    this.ensureAudioGraph();
    if (!this.ctx || !this.chain) return;
    void (async () => {
      if (this.ctx?.state === 'suspended') await this.ctx.resume();
      await this.chain?.waitUntilReady();
      if (!this.ctx) return;
      const t0 = this.ctx.currentTime + 0.02;
      const step = 0.125;
      const events: Array<{ at: number; notes: number[]; dur: number; pm?: boolean }> = [
        { at: 0, notes: [40, 47], dur: 0.22 },
        { at: step * 2, notes: [40], dur: 0.11, pm: true },
        { at: step * 3, notes: [40], dur: 0.11, pm: true },
        { at: step * 4, notes: [43, 50], dur: 0.24 },
        { at: step * 6, notes: [45, 52], dur: 0.26 },
        { at: step * 8, notes: [40, 47, 52], dur: 0.95 },
      ];
      for (const ev of events) {
        for (const midi of ev.notes) {
          this.pluckMidi(midi, t0 + ev.at, ev.dur, ev.pm ? 'pm' : undefined);
        }
      }
    })();
  }

  private ensureAudioGraph(): void {
    if (!this.ctx || !this.chain) {
      const ctx = getSharedAudioContext();
      this.ctx = ctx;
      this.chain = new PedalboardAudioChain(ctx);
      this.chain.setNamStatusListener((st) => this.onNamStatus?.(st));
      this.lastBoardSig = '';
    }
    this.syncPedalboardAudio();
  }

  private syncPedalboardAudio(): void {
    if (!this.chain) return;
    this.chain.setVolume(this.volume);
    const sig = JSON.stringify(this.pedalboard);
    if (sig !== this.lastBoardSig) {
      this.lastBoardSig = sig;
      this.chain.rebuild(this.pedalboard);
    }
  }

  private getPluckBuffer(midiNote: number): AudioBuffer | null {
    if (!this.ctx) return null;
    const key = `${this.pedalboard.pickup}:${midiNote}`;
    let buf = this.pluckCache.get(key);
    if (!buf) {
      buf = synthesizeGuitarPluckBuffer(this.ctx, midiNote, this.pedalboard.pickup, 1.8);
      if (this.pluckCache.size > 96) {
        const oldest = this.pluckCache.keys().next().value;
        if (oldest) this.pluckCache.delete(oldest);
      }
      this.pluckCache.set(key, buf);
    }
    return buf;
  }

  private scheduleLoop(): void {
    if (!this.isPlaying || !this.ctx) return;
    while (this.nextStepTime < this.ctx.currentTime + 0.12) {
      const bar = this.bars[this.curBar];
      if (!bar) {
        this.stop();
        this.onEnded?.();
        return;
      }

      const col = bar.columns[this.curStep];
      const effectiveBpm = this.baseBpm * this.speedRatio;
      const barSec = (60 / effectiveBpm) * 4;
      const stepSec = barSec / Math.max(1, bar.stepsPerBar);

      if (col) {
        this.scheduleColumn(bar, col, this.nextStepTime, stepSec);
      }

      const activeLoop = this.loopEnabled ? this.loopRange : null;
      this.nextStepTime += stepSec;

      // Exact note/step-granular loop wrap
      if (
        activeLoop &&
        compareTabPos({ bar: this.curBar, step: this.curStep }, { bar: activeLoop.endBar, step: activeLoop.endStep }) >= 0
      ) {
        this.curBar = activeLoop.startBar;
        this.curStep = activeLoop.startStep;
        continue;
      }

      this.curStep++;
      if (this.curStep >= bar.stepsPerBar) {
        this.curStep = 0;
        this.curBar++;
        if (this.curBar >= this.bars.length) {
          const remainingMs = Math.max(20, (this.nextStepTime - this.ctx.currentTime) * 1000);
          const id = window.setTimeout(() => {
            this.uiTimers.delete(id);
            this.stop();
            this.onEnded?.();
          }, remainingMs);
          this.uiTimers.add(id);
          return;
        }
      }
    }

    this.timerId = window.setTimeout(() => this.scheduleLoop(), 25);
  }

  private scheduleColumn(bar: TabBar, col: TabColumn, time: number, stepSec: number): void {
    if (!this.ctx) return;

    const stepsPerBeat = Math.max(1, Math.round(bar.stepsPerBar / 4));
    if (this.clickEnabled && col.stepInBar % stepsPerBeat === 0) {
      this.triggerClick(time, col.stepInBar === 0);
    }

    // Slight human strum offset (5ms) for multi-note chords
    col.notes.forEach((note, idx) => {
      this.pluckMidi(note.midiNote, time + idx * 0.005, Math.max(0.22, stepSec * 2.1), note.technique);
    });

    // Notify low-latency tab matcher ahead of time with exact speaker-output wallclock timestamp
    if (this.onColumnScheduled && col.notes.length > 0) {
      const outputLatSec =
        ((this.ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0) +
        (this.ctx.baseLatency ?? 0);
      const expectedOutputAtMs = performance.now() + (time - this.ctx.currentTime + outputLatSec) * 1000;
      this.onColumnScheduled(col, expectedOutputAtMs);
    }

    if (this.onCursor) {
      const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
      const id = window.setTimeout(() => {
        this.uiTimers.delete(id);
        if (this.isPlaying) {
          this.onCursor?.(bar.index, col.stepInBar, col);
        }
      }, delayMs);
      this.uiTimers.add(id);
    }
  }

  private pluckMidi(
    midiNote: number,
    time: number,
    durSec: number,
    technique?: TabNote['technique'],
  ): void {
    if (!this.ctx || !this.chain) return;
    const buffer = this.getPluckBuffer(midiNote);
    if (!buffer) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    if (technique === 'b') {
      src.playbackRate.setValueAtTime(1.0, time);
      src.playbackRate.linearRampToValueAtTime(Math.pow(2, 2 / 12), time + Math.min(0.16, durSec * 0.55));
    } else if (technique === 's') {
      src.playbackRate.setValueAtTime(Math.pow(2, -2 / 12), time);
      src.playbackRate.linearRampToValueAtTime(1.0, time + Math.min(0.09, durSec * 0.35));
    }

    const env = this.ctx.createGain();
    const rawHold = technique === 'pm' ? Math.min(0.15, durSec * 0.6) : durSec;
    const holdDur = Math.min(1.7, Math.max(0.11, rawHold));
    const releaseStart = Math.max(time + 0.04, time + holdDur - 0.06);
    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(1.0, time + 0.004);
    env.gain.setValueAtTime(1.0, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.001, time + holdDur + 0.05);

    src.connect(env);
    env.connect(this.chain.input);
    src.start(time);
    src.stop(time + holdDur + 0.07);
  }

  private triggerClick(time: number, isAccent: boolean): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isAccent ? 1400 : 1020, time);
    osc.frequency.exponentialRampToValueAtTime(isAccent ? 700 : 510, time + 0.014);
    env.gain.setValueAtTime(isAccent ? 0.22 : 0.14, time);
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.04);
    osc.connect(env);
    env.connect(this.ctx.destination);
    osc.start(time);
    osc.stop(time + 0.045);
  }
}
