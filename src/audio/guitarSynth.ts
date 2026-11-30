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

export interface SeekLoopDecision {
  startPos: TabPos;
  nextLoopEnabled: boolean;
  nextLoopRange: TabLoopRange | null;
}

/**
 * Resolves how clicking/seeking to `pos` interacts with loop mode:
 * - Loop off or no range yet: plays from `pos`, keeping loop state unchanged.
 * - Inside loop range: plays from `pos` and wraps within `loopRange`.
 * - Before loop start: plays from `pos` as a lead-in into `loopRange`, then loops it.
 * - After loop end: exits loop mode cleanly so playback continues forward from `pos`
 *   instead of snapping back to an earlier loop.
 */
export function resolveSeekWithLoop(
  pos: TabPos,
  loopEnabled: boolean,
  loopRange: TabLoopRange | null,
): SeekLoopDecision {
  if (!loopEnabled || !loopRange) {
    return { startPos: pos, nextLoopEnabled: loopEnabled, nextLoopRange: loopRange };
  }
  const endPos: TabPos = { bar: loopRange.endBar, step: loopRange.endStep };
  if (compareTabPos(pos, endPos) > 0) {
    return { startPos: pos, nextLoopEnabled: false, nextLoopRange: null };
  }
  return { startPos: pos, nextLoopEnabled: true, nextLoopRange: loopRange };
}

/**
 * Resolves where Play/Space begins from stopped state:
 * - Active loop range: starts from `activeCursor` if placed inside or before the loop
 *   (so clicking a spot while stopped plays from there), otherwise starts at `loopRange.start`.
 * - Otherwise: starts from `activeCursor` if set, or from `{ bar: 0, step: 0 }`.
 */
export function resolvePlayStartPos(
  activeCursor: TabPos | null,
  loopEnabled: boolean,
  loopRange: TabLoopRange | null,
): TabPos {
  if (loopEnabled && loopRange) {
    if (
      activeCursor &&
      compareTabPos(activeCursor, { bar: loopRange.endBar, step: loopRange.endStep }) <= 0
    ) {
      return activeCursor;
    }
    return { bar: loopRange.startBar, step: loopRange.startStep };
  }
  return activeCursor ?? { bar: 0, step: 0 };
}

/**
 * Lookahead Web Audio Guitar Tab Playback Engine powered by concert-pitched electric guitar DI
 * synthesis, Neural Amp Modeler (NAM WASM) + real `.wav` Cab IRs, and note-to-note drag looping.
 */
export class TabPlaybackEngine {
  private ctx: AudioContext | null = null;
  private chain: PedalboardAudioChain | null = null;
  private pluckCache = new Map<string, AudioBuffer>();
  private activeStringVoices = new Map<number, { env: GainNode; src: AudioBufferSourceNode }>();
  private pickStrokeCount = 0;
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
  private loopIteration = 0;
  private curBar = 0;
  private curStep = 0;
  private nextStepTime = 0;
  private timerId: number | null = null;
  private uiTimers = new Set<number>();

  public onCursor:
    | ((barIndex: number, stepInBar: number, column: TabColumn, iteration: number) => void)
    | null = null;
  public onColumnScheduled:
    | ((column: TabColumn, expectedOutputAtMs: number, iteration: number) => void)
    | null = null;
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

  /** Synchronously updates loop bounds so an immediate `start(pos)` sees the latest loop state. */
  public setLoop(loopEnabled: boolean, loopRange: TabLoopRange | null): void {
    this.loopEnabled = loopEnabled;
    this.loopRange = loopRange ? this.clampLoopRange(loopRange) : null;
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
      this.loopIteration = 0;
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
    this.chokeAllStrings();
  }

  private chokeAllStrings(): void {
    const now = this.ctx?.currentTime ?? 0;
    for (const voice of this.activeStringVoices.values()) {
      try {
        voice.env.gain.cancelScheduledValues(now);
        voice.env.gain.setTargetAtTime(0.0001, now, 0.004);
        voice.src.stop(now + 0.02);
      } catch {
        // Ignore already-stopped source
      }
    }
    this.activeStringVoices.clear();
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
      const events: Array<{ at: number; notes: Array<{ midi: number; str: number }>; dur: number; pm?: boolean }> = [
        { at: 0, notes: [{ midi: 40, str: 5 }, { midi: 47, str: 4 }], dur: 0.22 },
        { at: step * 2, notes: [{ midi: 40, str: 5 }], dur: 0.11, pm: true },
        { at: step * 3, notes: [{ midi: 40, str: 5 }], dur: 0.11, pm: true },
        { at: step * 4, notes: [{ midi: 43, str: 5 }, { midi: 50, str: 4 }], dur: 0.24 },
        { at: step * 6, notes: [{ midi: 45, str: 5 }, { midi: 52, str: 4 }], dur: 0.26 },
        { at: step * 8, notes: [{ midi: 40, str: 5 }, { midi: 47, str: 4 }, { midi: 52, str: 3 }], dur: 0.95 },
      ];
      for (const ev of events) {
        for (const n of ev.notes) {
          this.pluckMidi(n.midi, t0 + ev.at, ev.dur, ev.pm ? 'pm' : undefined, n.str);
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

  private getPluckBuffer(
    midiNote: number,
    technique?: TabNote['technique'],
    minDurSec = 1.8,
  ): AudioBuffer | null {
    if (!this.ctx) return null;
    const palmMuted = technique === 'pm';
    const legato = technique === 'h' || technique === 'p';
    const variant = palmMuted ? 'pm' : legato ? 'leg' : minDurSec > 2.2 ? 'long' : 'open';
    const key = `${this.pedalboard.pickup}:${midiNote}:${variant}`;
    let buf = this.pluckCache.get(key);
    if (!buf) {
      buf = synthesizeGuitarPluckBuffer(this.ctx, midiNote, this.pedalboard.pickup, {
        durationSec: palmMuted ? 0.35 : variant === 'long' ? 4.2 : 1.9,
        palmMuted,
        legato,
      });
      if (this.pluckCache.size > 160) {
        const oldest = this.pluckCache.keys().next().value;
        if (oldest) this.pluckCache.delete(oldest);
      }
      this.pluckCache.set(key, buf);
    }
    return buf;
  }

  private getEffectiveBpmAtBar(barIndex: number): number {
    let rawBpm = this.baseBpm;
    for (let i = Math.min(barIndex, this.bars.length - 1); i >= 0; i--) {
      const barBpm = this.bars[i]?.bpm;
      if (typeof barBpm === 'number' && barBpm >= 30 && barBpm <= 280) {
        rawBpm = barBpm;
        break;
      }
    }
    return rawBpm * this.speedRatio;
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
      const effectiveBpm = this.getEffectiveBpmAtBar(this.curBar);
      const beats = bar.beats ?? 4;
      const barSec = (60 / effectiveBpm) * beats;
      const stepSec = barSec / Math.max(1, bar.stepsPerBar);

      if (col) {
        this.scheduleColumn(bar, col, this.nextStepTime, stepSec, this.loopIteration);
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
        this.loopIteration++;
        continue;
      }

      this.curStep++;
      if (this.curStep >= bar.stepsPerBar) {
        this.curStep = 0;
        this.curBar++;
        if (this.curBar >= this.bars.length) {
          if (this.loopEnabled) {
            this.curBar = 0;
            this.curStep = 0;
            this.loopIteration++;
            continue;
          }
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

  /**
   * Computes exact musical sustain in seconds for an attacked note, including any
   * chained `tied: true` continuations on the same string (within the bar or across barlines).
   */
  private computeNoteSustainSec(
    bar: TabBar,
    stepInBar: number,
    note: TabNote,
    stepSec: number,
  ): number {
    const baseSteps = Math.max(1, note.durationSteps ?? 1);
    let totalSec = baseSteps * stepSec;

    // Walk forward across subsequent steps & bars to sum chained tied continuations
    let scanBarIdx = bar.index;
    let scanStep = stepInBar + baseSteps;
    let safetyHops = 0;

    while (safetyHops < 8) {
      safetyHops++;
      let curBar = this.bars[scanBarIdx];
      if (!curBar) break;

      while (scanStep >= curBar.stepsPerBar) {
        scanStep -= curBar.stepsPerBar;
        scanBarIdx++;
        curBar = this.bars[scanBarIdx];
        if (!curBar) break;
      }
      if (!curBar) break;

      const nextCol = curBar.columns[scanStep];
      if (!nextCol) break;

      const curBarBpm = this.getEffectiveBpmAtBar(curBar.index);
      const curBarStepSec = ((60 / curBarBpm) * (curBar.beats ?? 4)) / Math.max(1, curBar.stepsPerBar);

      // Entire sustain-only empty bar (e.g. tied chord holding across bar 41 in Run To The Hills)
      if (curBar.columns.every((c) => c.notes.length === 0) && scanStep === 0) {
        totalSec += curBar.stepsPerBar * curBarStepSec;
        scanStep = curBar.stepsPerBar;
        continue;
      }

      const tiedMatch = nextCol.notes.find(
        (n) => n.tied && n.stringIndex === note.stringIndex && n.fret === note.fret,
      );
      if (!tiedMatch) break;

      const tiedSteps = Math.max(1, tiedMatch.durationSteps ?? 1);
      totalSec += tiedSteps * curBarStepSec;
      scanStep += tiedSteps;
    }

    return Math.min(4.1, Math.max(0.12, totalSec));
  }

  private scheduleColumn(
    bar: TabBar,
    col: TabColumn,
    time: number,
    stepSec: number,
    iteration: number,
  ): void {
    if (!this.ctx) return;

    const stepsPerBeat = Math.max(1, Math.round(bar.stepsPerBar / (bar.beats ?? 4)));
    if (this.clickEnabled && col.stepInBar % stepsPerBeat === 0) {
      this.triggerClick(time, col.stepInBar === 0);
    }

    // Only pluck newly attacked notes (skip `tied: true` sustain continuations so they ring cleanly!)
    const attackNotes = col.notes.filter((n) => !n.tied);
    if (attackNotes.length > 0) {
      const strokeAccent = this.pickStrokeCount++ % 2 === 0 ? 1.0 : 0.91;
      attackNotes.forEach((note, idx) => {
        const effectiveTech = note.technique ?? (col.isPalmMuted ? 'pm' : undefined);
        const sustainSec = this.computeNoteSustainSec(bar, col.stepInBar, note, stepSec);
        this.pluckMidi(
          note.midiNote,
          time + idx * 0.004,
          sustainSec,
          effectiveTech,
          note.stringIndex,
          strokeAccent,
        );
      });
    }

    // Notify low-latency tab matcher only for newly attacked notes (never penalize holding a tie!)
    if (this.onColumnScheduled && attackNotes.length > 0) {
      const outputLatSec =
        ((this.ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0) +
        (this.ctx.baseLatency ?? 0);
      const expectedOutputAtMs = performance.now() + (time - this.ctx.currentTime + outputLatSec) * 1000;
      this.onColumnScheduled(
        attackNotes.length === col.notes.length ? col : { ...col, notes: attackNotes },
        expectedOutputAtMs,
        iteration,
      );
    }

    if (this.onCursor) {
      const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
      const id = window.setTimeout(() => {
        this.uiTimers.delete(id);
        if (this.isPlaying) {
          this.onCursor?.(bar.index, col.stepInBar, col, iteration);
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
    stringIndex?: number,
    velocity = 1.0,
  ): void {
    if (!this.ctx || !this.chain) return;
    const buffer = this.getPluckBuffer(midiNote, technique, durSec);
    if (!buffer) return;

    // Per-string monophonic choking: a new note on the same string smoothly silences the previous one
    if (stringIndex !== undefined) {
      const prev = this.activeStringVoices.get(stringIndex);
      if (prev) {
        try {
          prev.env.gain.cancelScheduledValues(time);
          prev.env.gain.setTargetAtTime(0.0001, time, 0.0025);
          prev.src.stop(time + 0.015);
        } catch {
          // Ignore already-stopped voice
        }
      }
    }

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
    const isPm = technique === 'pm';
    const isLegato = technique === 'h' || technique === 'p';
    const gainLevel = Math.max(0.4, Math.min(1.05, velocity * (isLegato ? 0.82 : 1.0)));
    const rawHold = isPm ? Math.min(0.13, durSec * 0.65) : durSec;
    const holdDur = isPm ? Math.max(0.07, rawHold) : Math.min(4.0, Math.max(0.12, rawHold));
    const releaseDur = isPm ? 0.022 : 0.055;
    const releaseStart = Math.max(time + 0.025, time + holdDur - releaseDur);

    env.gain.setValueAtTime(0.0008, time);
    env.gain.linearRampToValueAtTime(gainLevel, time + (isLegato ? 0.006 : 0.002));
    env.gain.setValueAtTime(gainLevel, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.0008, time + holdDur + 0.018);

    src.connect(env);
    env.connect(this.chain.input);
    src.start(time);
    src.stop(time + holdDur + 0.03);

    if (stringIndex !== undefined) {
      const voice = { env, src };
      this.activeStringVoices.set(stringIndex, voice);
      src.onended = () => {
        if (this.activeStringVoices.get(stringIndex) === voice) {
          this.activeStringVoices.delete(stringIndex);
        }
      };
    }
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
