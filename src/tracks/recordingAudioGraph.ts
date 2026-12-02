import { resolveChannelIndices, type RecordingChannelMode } from './recordingUtils';
import { clampSyncCompensationMs } from './recordingSyncCalibration';

export interface PlayAlongAudioGraphOptions {
  readonly ctx: AudioContext;
  readonly mixOutputBus: GainNode;
  readonly guitarStream: MediaStream;
  readonly channelMode: RecordingChannelMode;
  readonly guitarGain: number;
  readonly backingGain: number;
  readonly monitorGuitar: boolean;
  readonly syncCompensationMs: number;
}

export interface PlayAlongLoudnessSnapshot {
  /** Post-slider guitar peak (0..1) for live recording meter. */
  readonly guitarPeak: number;
  /** Post-slider guitar RMS (0..1). */
  readonly guitarRms: number;
  /** Pre-fader raw guitar peak (0..1), unaffected by Recorded Guitar slider. */
  readonly rawGuitarPeak: number;
  /** Pre-fader raw guitar RMS (0..1), unaffected by Recorded Guitar slider. */
  readonly rawGuitarRms: number;
  /** Post-slider backing track peak (0..1) for live recording meter. */
  readonly backingPeak: number;
  /** Post-slider backing track RMS (0..1). */
  readonly backingRms: number;
  /** Pre-fader backing track RMS (0..1) entering Recorded Track slider. */
  readonly rawBackingRms: number;
}

function measureBufferStats(buf: Float32Array): { readonly peak: number; readonly rms: number } {
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < buf.length; i += 1) {
    const v = buf[i]!;
    const abs = v < 0 ? -v : v;
    if (abs > peak) peak = abs;
    sumSq += v * v;
  }
  const rms = buf.length > 0 ? Math.sqrt(sumSq / buf.length) : 0;
  return { peak: Math.min(1, peak), rms: Math.min(1, rms) };
}

/**
 * Web Audio routing graph that blends the active Track Extraction mix bus with live
 * guitar input into a single stereo MediaStream for MediaRecorder, plus round-trip
 * latency compensation on the recorded backing branch, optional headphone monitoring,
 * and dual-channel pre/post loudness metering for zero-monitoring auto-balancing.
 */
export class PlayAlongAudioGraph {
  private readonly ctx: AudioContext;
  private readonly mixOutputBus: GainNode;
  private readonly guitarSource: MediaStreamAudioSourceNode;
  private readonly splitter: ChannelSplitterNode;
  private readonly merger: ChannelMergerNode;
  private readonly guitarGainNode: GainNode;
  private readonly backingSyncDelayNode: DelayNode;
  private readonly backingGainNode: GainNode;
  private readonly monitorGainNode: GainNode;
  private readonly safetyLimiter: DynamicsCompressorNode;
  private readonly recordDestination: MediaStreamAudioDestinationNode;
  private readonly guitarAnalyser: AnalyserNode;
  private readonly backingAnalyser: AnalyserNode;
  private readonly guitarBuffer: Float32Array<ArrayBuffer>;
  private readonly backingBuffer: Float32Array<ArrayBuffer>;
  private readonly sourceChannels: number;
  private currentGuitarGain: number;
  private currentBackingGain: number;
  private monitorConnected = false;
  private disposed = false;

  constructor(options: PlayAlongAudioGraphOptions) {
    const { ctx, mixOutputBus, guitarStream } = options;
    this.ctx = ctx;
    this.mixOutputBus = mixOutputBus;
    this.currentGuitarGain = Math.max(0, Math.min(2, options.guitarGain));
    this.currentBackingGain = Math.max(0, Math.min(2, options.backingGain));

    this.guitarSource = ctx.createMediaStreamSource(guitarStream);
    this.guitarSource.channelInterpretation = 'discrete';

    const trackChannels = guitarStream.getAudioTracks()[0]?.getSettings().channelCount ?? 2;
    this.sourceChannels = Math.max(
      1,
      Math.min(8, Math.max(this.guitarSource.channelCount, trackChannels)),
    );

    this.splitter = ctx.createChannelSplitter(this.sourceChannels);
    this.merger = ctx.createChannelMerger(2);

    this.guitarGainNode = ctx.createGain();
    this.guitarGainNode.gain.value = this.currentGuitarGain;

    // Delays ONLY the backing track branch entering the recorder (NOT your live headphones!)
    // so your guitar (delayed by headphone output + USB/WebKit input capture latency) locks on the beat.
    this.backingSyncDelayNode = ctx.createDelay(1.0);
    this.backingSyncDelayNode.delayTime.value =
      clampSyncCompensationMs(options.syncCompensationMs) / 1000;

    this.backingGainNode = ctx.createGain();
    this.backingGainNode.gain.value = this.currentBackingGain;

    this.monitorGainNode = ctx.createGain();
    this.monitorGainNode.gain.value = options.monitorGuitar ? 1 : 0;

    // Gentle broadcast safety limiter so loud stems + high-gain guitar never clip the recorded video
    this.safetyLimiter = ctx.createDynamicsCompressor();
    this.safetyLimiter.threshold.value = -1.5;
    this.safetyLimiter.knee.value = 6;
    this.safetyLimiter.ratio.value = 10;
    this.safetyLimiter.attack.value = 0.002;
    this.safetyLimiter.release.value = 0.06;

    this.recordDestination = ctx.createMediaStreamDestination();

    // Tap PRE-fader guitar (merger) and PRE-fader backing mix (mixOutputBus) so loudness balancing
    // and sync calibration always observe true source energy regardless of slider position.
    this.guitarAnalyser = ctx.createAnalyser();
    this.guitarAnalyser.fftSize = 1024;
    this.guitarAnalyser.smoothingTimeConstant = 0.25;
    this.guitarBuffer = new Float32Array(new ArrayBuffer(this.guitarAnalyser.fftSize * 4));

    this.backingAnalyser = ctx.createAnalyser();
    this.backingAnalyser.fftSize = 1024;
    this.backingAnalyser.smoothingTimeConstant = 0.25;
    this.backingBuffer = new Float32Array(new ArrayBuffer(this.backingAnalyser.fftSize * 4));

    // Wire guitar path: source -> splitter -> merger (stereo) -> guitarGain -> limiter -> recorder
    this.guitarSource.connect(this.splitter);
    this.applyChannelRouting(options.channelMode);
    this.merger.connect(this.guitarGainNode);
    this.merger.connect(this.guitarAnalyser);
    this.guitarGainNode.connect(this.safetyLimiter);

    // Optional software headphone monitor: keep disconnected from ctx.destination while muted so
    // attaching the recorder graph during live playback never perturbs the active AudioContext output bus.
    this.guitarGainNode.connect(this.monitorGainNode);
    if (options.monitorGuitar) {
      this.monitorGainNode.connect(ctx.destination);
      this.monitorConnected = true;
    }

    // Wire Track Extraction master mix tap -> syncDelay -> backingGain -> limiter -> recorder
    this.mixOutputBus.connect(this.backingSyncDelayNode);
    this.mixOutputBus.connect(this.backingAnalyser);
    this.backingSyncDelayNode.connect(this.backingGainNode);
    this.backingGainNode.connect(this.safetyLimiter);
    this.safetyLimiter.connect(this.recordDestination);
  }

  public get recordedStream(): MediaStream {
    return this.recordDestination.stream;
  }

  public get detectedChannels(): number {
    return this.sourceChannels;
  }

  public setChannelMode(mode: RecordingChannelMode): void {
    if (this.disposed) return;
    try {
      this.splitter.disconnect();
    } catch {
      // Already disconnected.
    }
    this.applyChannelRouting(mode);
  }

  public setGuitarGain(value: number): void {
    if (this.disposed) return;
    const clamped = Math.max(0, Math.min(2, value));
    this.currentGuitarGain = clamped;
    this.guitarGainNode.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.012);
  }

  public setBackingGain(value: number): void {
    if (this.disposed) return;
    const clamped = Math.max(0, Math.min(2, value));
    this.currentBackingGain = clamped;
    this.backingGainNode.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.012);
  }

  public setMonitorGuitar(enabled: boolean): void {
    if (this.disposed) return;
    if (enabled && !this.monitorConnected) {
      this.monitorGainNode.connect(this.ctx.destination);
      this.monitorConnected = true;
    } else if (!enabled && this.monitorConnected) {
      try {
        this.monitorGainNode.disconnect(this.ctx.destination);
      } catch {
        // Already disconnected.
      }
      this.monitorConnected = false;
    }
    this.monitorGainNode.gain.setTargetAtTime(enabled ? 1 : 0, this.ctx.currentTime, 0.012);
  }

  public setSyncCompensationMs(ms: number): void {
    if (this.disposed) return;
    const delaySec = clampSyncCompensationMs(ms) / 1000;
    this.backingSyncDelayNode.delayTime.setTargetAtTime(delaySec, this.ctx.currentTime, 0.015);
  }

  public readGuitarPeakLevel(): number {
    if (this.disposed) return 0;
    this.guitarAnalyser.getFloatTimeDomainData(this.guitarBuffer);
    return measureBufferStats(this.guitarBuffer).peak;
  }

  public readLoudnessSnapshot(): PlayAlongLoudnessSnapshot {
    if (this.disposed) {
      return {
        guitarPeak: 0,
        guitarRms: 0,
        rawGuitarPeak: 0,
        rawGuitarRms: 0,
        backingPeak: 0,
        backingRms: 0,
        rawBackingRms: 0,
      };
    }
    this.guitarAnalyser.getFloatTimeDomainData(this.guitarBuffer);
    this.backingAnalyser.getFloatTimeDomainData(this.backingBuffer);
    const g = measureBufferStats(this.guitarBuffer);
    const b = measureBufferStats(this.backingBuffer);
    return {
      guitarPeak: Math.min(1, g.peak * this.currentGuitarGain),
      guitarRms: Math.min(1, g.rms * this.currentGuitarGain),
      rawGuitarPeak: g.peak,
      rawGuitarRms: g.rms,
      backingPeak: Math.min(1, b.peak * this.currentBackingGain),
      backingRms: Math.min(1, b.rms * this.currentBackingGain),
      rawBackingRms: b.rms,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.mixOutputBus.disconnect(this.backingSyncDelayNode);
    } catch {
      // Already disconnected.
    }
    try {
      this.mixOutputBus.disconnect(this.backingAnalyser);
    } catch {
      // Already disconnected.
    }
    const nodes: AudioNode[] = [
      this.guitarSource,
      this.splitter,
      this.merger,
      this.guitarGainNode,
      this.backingSyncDelayNode,
      this.backingGainNode,
      this.monitorGainNode,
      this.safetyLimiter,
      this.guitarAnalyser,
      this.backingAnalyser,
    ];
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore teardown disconnect errors.
      }
    }
  }

  private applyChannelRouting(mode: RecordingChannelMode): void {
    const [leftCh, rightCh] = resolveChannelIndices(mode, this.sourceChannels);
    this.splitter.connect(this.merger, leftCh, 0);
    this.splitter.connect(this.merger, rightCh, 1);
  }
}
