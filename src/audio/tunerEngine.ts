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
  pitch: TunerPitch | null;
}

const MIN_RMS = 0.014;
const MIN_CLARITY = 0.8;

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

/** Lightweight chromatic pitch tracker exclusively powering the Chromatic Tuner. */
export class TunerEngine {
  private snapshot: TunerSnapshot = {
    status: 'idle',
    error: null,
    devices: [],
    selectedDeviceId: '',
    pitch: null,
  };
  private listeners = new Set<() => void>();
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;

  public getSnapshot = (): TunerSnapshot => this.snapshot;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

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
      const activeId = this.stream.getAudioTracks()[0]?.getSettings().deviceId ?? deviceId;

      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.source = ctx.createMediaStreamSource(this.stream);
      this.source.connect(this.analyser);

      this.update({ status: 'connected', devices: inputs, selectedDeviceId: activeId });
      this.startLoop(ctx);
    } catch (err) {
      this.teardown();
      this.update({ status: 'error', error: mapAudioError(err), pitch: null });
    }
  }

  public disconnect(): void {
    this.teardown();
    this.update({ status: 'idle', pitch: null, error: null });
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

    const tick = () => {
      this.rafId = window.requestAnimationFrame(tick);
      if (!this.analyser) return;
      this.analyser.getFloatTimeDomainData(buffer);

      let sumSq = 0;
      for (let i = 0; i < buffer.length; i++) {
        const sample = buffer[i] ?? 0;
        sumSq += sample * sample;
      }
      const rms = Math.sqrt(sumSq / buffer.length);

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
