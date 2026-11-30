import { PitchDetector } from 'pitchy';
import { getSharedAudioContext } from './audioContext';

export interface TunerPitch {
  midiNote: number;
  frequency: number;
  cents: number;
}

export interface TunerSnapshot {
  status: 'idle' | 'connecting' | 'connected' | 'error';
  error: string | null;
  devices: MediaDeviceInfo[];
  selectedDeviceId: string;
  activeDeviceLabel: string | null;
  pitch: TunerPitch | null;
}

export type TunerOnsetListener = (atMs: number, strength: number) => void;

const MIN_RMS = 0.014;
const MIN_CLARITY = 0.8;
const ONSET_MIN_RMS = 0.032;
const ONSET_RATIO = 1.65;
const ONSET_DEBOUNCE_MS = 55;

function freqToPitch(frequency: number): TunerPitch {
  const midiNote = Math.round(69 + 12 * Math.log2(frequency / 440));
  const exactFreq = 440 * Math.pow(2, (midiNote - 69) / 12);
  const cents = 1200 * Math.log2(frequency / exactFreq);
  return { midiNote, frequency, cents };
}

function mapAudioError(err: unknown): string {
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'Audio input is not supported in this browser.';
  }
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone permission was blocked. Allow microphone access in browser settings.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No audio input device found. Connect a microphone or audio interface.';
  }
  return 'Could not connect to the audio input.';
}

/**
 * Web Audio (`getUserMedia`) chromatic pitch & pick-onset engine powering the browser
 * Chromatic Tuner and providing seamless web-mode fallback for Bend, Legato, CAGED, and Tab Matching.
 */
export class TunerEngine {
  private snapshot: TunerSnapshot = {
    status: 'idle',
    error: null,
    devices: [],
    selectedDeviceId: '',
    activeDeviceLabel: null,
    pitch: null,
  };
  private listeners = new Set<() => void>();
  private onsetListeners = new Set<TunerOnsetListener>();
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private activeLeases = 0;

  public getSnapshot = (): TunerSnapshot => this.snapshot;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  public subscribeOnset = (listener: TunerOnsetListener): (() => void) => {
    this.onsetListeners.add(listener);
    return () => this.onsetListeners.delete(listener);
  };

  /** Reference-counted lease so web-mode drills cleanly release `getUserMedia` when stopped. */
  public acquire(): () => void {
    this.activeLeases++;
    if (this.snapshot.status !== 'connected' && this.snapshot.status !== 'connecting') {
      void this.connect();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeLeases = Math.max(0, this.activeLeases - 1);
      if (this.activeLeases === 0) {
        this.disconnect();
      }
    };
  }

  public async connect(deviceId = this.snapshot.selectedDeviceId): Promise<void> {
    if (this.snapshot.status === 'connecting') return;
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') void ctx.resume();

    this.teardown();
    this.update({ status: 'connecting', error: null });

    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
          echoCancellation: false,
          autoGainControl: false,
          noiseSuppression: false,
        },
      });

      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const inputs = allDevices.filter((d) => d.kind === 'audioinput');
      const track = this.stream.getAudioTracks()[0];
      const activeId = track?.getSettings().deviceId ?? deviceId;
      const matchedDev = inputs.find((d) => d.deviceId === activeId);
      const activeDeviceLabel = matchedDev?.label || track?.label || null;

      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.source = ctx.createMediaStreamSource(this.stream);
      this.source.connect(this.analyser);

      this.update({
        status: 'connected',
        devices: inputs,
        selectedDeviceId: activeId,
        activeDeviceLabel,
      });
      this.startLoop(ctx);
    } catch (err) {
      this.teardown();
      this.update({
        status: 'error',
        error: mapAudioError(err),
        pitch: null,
        activeDeviceLabel: null,
      });
    }
  }

  public disconnect(): void {
    this.teardown();
    this.update({ status: 'idle', pitch: null, error: null, activeDeviceLabel: null });
  }

  public selectDevice(deviceId: string): void {
    this.update({ selectedDeviceId: deviceId });
    if (this.snapshot.status === 'connected') {
      void this.connect(deviceId);
    }
  }

  private startLoop(ctx: AudioContext): void {
    if (!this.analyser) return;
    const detector = PitchDetector.forFloat32Array(this.analyser.fftSize);
    const buffer = new Float32Array(detector.inputLength);
    let emaRms = 0;
    let lastOnsetMs = -Infinity;

    const tick = () => {
      this.rafId = window.requestAnimationFrame(tick);
      if (!this.analyser) return;
      this.analyser.getFloatTimeDomainData(buffer);

      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < buffer.length; i++) {
        const sample = buffer[i] ?? 0;
        sumSq += sample * sample;
        const abs = Math.abs(sample);
        if (abs > peak) peak = abs;
      }
      const rms = Math.sqrt(sumSq / buffer.length);

      const nowMs = performance.now();
      if (
        this.onsetListeners.size > 0 &&
        rms >= ONSET_MIN_RMS &&
        rms > Math.max(0.012, emaRms) * ONSET_RATIO &&
        nowMs - lastOnsetMs >= ONSET_DEBOUNCE_MS
      ) {
        lastOnsetMs = nowMs;
        this.onsetListeners.forEach((fn) => fn(nowMs - 22, peak));
      }
      emaRms = emaRms * 0.82 + rms * 0.18;

      let pitch: TunerPitch | null = null;
      if (rms > MIN_RMS) {
        const [frequency, clarity] = detector.findPitch(buffer, ctx.sampleRate);
        if (clarity > MIN_CLARITY && frequency > 55 && frequency < 1400) {
          pitch = freqToPitch(frequency);
        }
      }

      if (pitch || this.snapshot.pitch) {
        this.update({ pitch });
      }
    };
    tick();
  }

  private teardown(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.source?.disconnect();
    this.source = null;
    this.analyser = null;
  }

  private update(patch: Partial<TunerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener());
  }
}

export const tunerEngine = new TunerEngine();
