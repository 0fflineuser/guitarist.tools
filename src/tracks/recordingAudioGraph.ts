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

/**
 * Web Audio routing graph that blends the active Track Extraction mix bus with live
 * guitar input into a single stereo MediaStream for MediaRecorder, plus round-trip
 * latency compensation on the recorded backing branch, optional headphone monitoring,
 * and live guitar peak metering.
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
  private readonly analyser: AnalyserNode;
  private readonly timeDomainBuffer: Float32Array<ArrayBuffer>;
  private readonly sourceChannels: number;
  private disposed = false;

  constructor(options: PlayAlongAudioGraphOptions) {
    const { ctx, mixOutputBus, guitarStream } = options;
    this.ctx = ctx;
    this.mixOutputBus = mixOutputBus;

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
    this.guitarGainNode.gain.value = options.guitarGain;

    // Delays ONLY the backing track branch entering the recorder (NOT your live headphones!)
    // so your guitar (delayed by headphone output + USB/WebKit input capture latency) locks on the beat.
    this.backingSyncDelayNode = ctx.createDelay(1.0);
    this.backingSyncDelayNode.delayTime.value =
      clampSyncCompensationMs(options.syncCompensationMs) / 1000;

    this.backingGainNode = ctx.createGain();
    this.backingGainNode.gain.value = options.backingGain;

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

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.25;
    this.timeDomainBuffer = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));

    // Wire guitar path: source -> splitter -> merger (stereo) -> guitarGain -> limiter -> recorder
    this.guitarSource.connect(this.splitter);
    this.applyChannelRouting(options.channelMode);
    this.merger.connect(this.guitarGainNode);
    this.guitarGainNode.connect(this.safetyLimiter);
    this.guitarGainNode.connect(this.analyser);

    // Optional software headphone monitor (kept muted by default for hardware-monitored amp modelers)
    this.guitarGainNode.connect(this.monitorGainNode);
    this.monitorGainNode.connect(ctx.destination);

    // Wire Track Extraction master mix tap -> syncDelay -> backingGain -> limiter -> recorder
    this.mixOutputBus.connect(this.backingSyncDelayNode);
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
    this.guitarGainNode.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.012);
  }

  public setBackingGain(value: number): void {
    if (this.disposed) return;
    const clamped = Math.max(0, Math.min(2, value));
    this.backingGainNode.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.012);
  }

  public setMonitorGuitar(enabled: boolean): void {
    if (this.disposed) return;
    this.monitorGainNode.gain.setTargetAtTime(enabled ? 1 : 0, this.ctx.currentTime, 0.012);
  }

  public setSyncCompensationMs(ms: number): void {
    if (this.disposed) return;
    const delaySec = clampSyncCompensationMs(ms) / 1000;
    this.backingSyncDelayNode.delayTime.setTargetAtTime(delaySec, this.ctx.currentTime, 0.015);
  }

  public readGuitarPeakLevel(): number {
    if (this.disposed) return 0;
    this.analyser.getFloatTimeDomainData(this.timeDomainBuffer);
    let peak = 0;
    for (let i = 0; i < this.timeDomainBuffer.length; i += 1) {
      const abs = Math.abs(this.timeDomainBuffer[i]!);
      if (abs > peak) peak = abs;
    }
    return Math.min(1, peak);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.mixOutputBus.disconnect(this.backingSyncDelayNode);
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
      this.analyser,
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
