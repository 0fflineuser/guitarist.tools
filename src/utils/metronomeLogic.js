import { getSharedAudioContext } from './audioContext';

// The scheduler runs on a grid of 12 ticks per beat, which divides evenly into
// eighths (6), triplets (4) and sixteenths (3).
export const TICKS_PER_BEAT = 12;

const SUBDIVISION_TICKS = { 1: 12, 2: 6, 3: 4, 4: 3 };

/**
 * Lookahead Web Audio metronome. Timing is scheduled on the audio clock, so it
 * stays drift-free regardless of rendering load.
 *
 * Each feature that needs a click creates its own instance, so settings and
 * callbacks never leak between the floating widget and the practice modes.
 */
export class Metronome {
  constructor({ tempo = 120, beatsPerBar = 4, subdivision = 1, volume = 0.8, soundType = 'synth' } = {}) {
    this.audioContext = null;
    this.currentTick = 0;
    this.nextNoteTime = 0;
    this.scheduleAheadTime = 0.1; // seconds
    this.lookahead = 25; // ms
    this.timerID = null;
    this.isPlaying = false;

    this.tempo = tempo;
    this.beatsPerBar = beatsPerBar;
    this.subdivision = subdivision; // 1 = quarter, 2 = eighth, 3 = triplet, 4 = sixteenth
    this.volume = volume;
    this.soundType = soundType; // 'synth' | 'woodblock' | 'cowbell'

    /** UI callback fired at (approximately) the moment a click is heard. */
    this.onTick = null;
    /** Fired at schedule time for every grid tick: `(tick, audioTime)`. */
    this.onStep = null;

    this.uiTimeouts = new Set();
  }

  advance() {
    this.nextNoteTime += 60 / this.tempo / TICKS_PER_BEAT;
    this.currentTick++;
    if (this.currentTick >= this.beatsPerBar * TICKS_PER_BEAT) {
      this.currentTick = 0;
    }
  }

  scheduleTick(tick, time) {
    this.onStep?.(tick, time);

    const isBeat = tick % TICKS_PER_BEAT === 0;
    const isSubdivision = !isBeat && tick % SUBDIVISION_TICKS[this.subdivision] === 0;
    if (!isBeat && !isSubdivision) return;

    const isAccent = tick === 0;

    if (this.onTick) {
      const beatNumber = Math.floor(tick / TICKS_PER_BEAT);
      const delay = Math.max(0, (time - this.audioContext.currentTime) * 1000);
      const id = setTimeout(() => {
        this.uiTimeouts.delete(id);
        this.onTick?.(isAccent, isBeat, isSubdivision, beatNumber);
      }, delay);
      this.uiTimeouts.add(id);
    }

    if (this.volume <= 0) return;
    const clickVolume = isAccent ? this.volume : isBeat ? this.volume * 0.8 : this.volume * 0.4;
    this.playClick(time, clickVolume, isAccent, isBeat);
  }

  playClick(time, clickVolume, isAccent, isBeat) {
    const ctx = this.audioContext;
    const envelope = ctx.createGain();
    envelope.connect(ctx.destination);

    if (this.soundType === 'woodblock') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(isAccent ? 1400 : isBeat ? 1100 : 900, time);
      osc.frequency.exponentialRampToValueAtTime(isAccent ? 700 : isBeat ? 550 : 450, time + 0.015);
      envelope.gain.setValueAtTime(clickVolume * 0.5, time);
      envelope.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
      osc.connect(envelope);
      osc.start(time);
      osc.stop(time + 0.06);
    } else if (this.soundType === 'cowbell') {
      const ratio = isAccent ? 1.2 : isBeat ? 1.0 : 0.85;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 3;
      filter.frequency.value = 800 * ratio;
      filter.connect(envelope);
      envelope.gain.setValueAtTime(clickVolume * 0.35, time);
      envelope.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
      [540, 800].forEach((f) => {
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.value = f * ratio;
        osc.connect(filter);
        osc.start(time);
        osc.stop(time + 0.1);
      });
    } else {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = isAccent ? 1000 : isBeat ? 800 : 600;
      envelope.gain.setValueAtTime(clickVolume, time);
      envelope.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
      osc.connect(envelope);
      osc.start(time);
      osc.stop(time + 0.05);
    }
  }

  scheduler() {
    while (this.nextNoteTime < this.audioContext.currentTime + this.scheduleAheadTime) {
      this.scheduleTick(this.currentTick, this.nextNoteTime);
      this.advance();
    }
    this.timerID = setTimeout(() => this.scheduler(), this.lookahead);
  }

  /** Starts playback and returns the audio time of the first downbeat. */
  start() {
    if (this.isPlaying) return this.startTime;
    this.audioContext = getSharedAudioContext();
    if (this.audioContext.state === 'suspended') this.audioContext.resume();

    this.isPlaying = true;
    this.currentTick = 0;
    this.nextNoteTime = this.audioContext.currentTime + 0.05;
    this.startTime = this.nextNoteTime;
    this.scheduler();
    return this.startTime;
  }

  stop() {
    this.isPlaying = false;
    clearTimeout(this.timerID);
    this.uiTimeouts.forEach(clearTimeout);
    this.uiTimeouts.clear();
  }

  setTempo(tempo) {
    this.tempo = Math.max(30, Math.min(tempo, 300));
  }

  setBeatsPerBar(beats) {
    this.beatsPerBar = beats;
  }

  setSubdivision(subdivision) {
    this.subdivision = subdivision;
  }

  setStepHandler(handler) {
    this.onStep = handler;
  }

  setVolume(volume) {
    this.volume = volume;
  }

  setSoundType(type) {
    this.soundType = type;
  }
}

/** The instance behind the floating metronome widget. */
export const metronome = new Metronome();
