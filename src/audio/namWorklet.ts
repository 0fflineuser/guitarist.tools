import { createNamModule, NamWasmModule } from '@opendaw/nam-wasm';

// Minimal ambient declarations for the AudioWorkletGlobalScope
declare const sampleRate: number;
declare function registerProcessor(name: string, processorCtor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: { processorOptions?: Record<string, unknown> });
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean;
}

type WorkletInMsg =
  | { type: 'loadModel'; modelJson: string; requestId: number }
  | { type: 'unloadModel' }
  | {
      type: 'setParams';
      inputDb: number;
      outputDb: number;
      normalize: boolean;
      gateThresholdDb: number;
      enabled: boolean;
    }
  | { type: 'reset' };

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Real-time Neural Amp Modeler (NAM) AudioWorkletProcessor powered by
 * Steven Atkinson's NeuralAmpModelerCore compiled to WebAssembly (@opendaw/nam-wasm).
 */
class NamAudioWorkletProcessor extends AudioWorkletProcessor {
  private nam: NamWasmModule | null = null;
  private instanceId = -1;
  private pendingModel: { modelJson: string; requestId: number } | null = null;

  private enabled = true;
  private inputGain = 1.0;
  private outputGain = 1.0;
  private normalize = true;
  private loudnessCompGain = 1.0;
  private gateThresholdLin = 0;
  private gateEnv = 0;

  private inScratch = new Float32Array(128);
  private outScratch = new Float32Array(128);

  constructor(options?: { processorOptions?: Record<string, unknown> }) {
    super(options);
    const wasmBinary = options?.processorOptions?.wasmBinary as ArrayBuffer | undefined;
    this.port.onmessage = (event: MessageEvent<WorkletInMsg>) => this.onMessage(event.data);
    void this.initWasm(wasmBinary);
  }

  private async initWasm(wasmBinary?: ArrayBuffer): Promise<void> {
    try {
      const emModule = await createNamModule(wasmBinary ? { wasmBinary } : undefined);
      const nam = NamWasmModule.fromModule(emModule, 128);
      nam.setSampleRate(sampleRate);
      nam.setMaxBufferSize(128);
      this.nam = nam;
      this.instanceId = nam.createInstance();
      this.port.postMessage({ type: 'ready', sampleRate });

      if (this.pendingModel) {
        const pending = this.pendingModel;
        this.pendingModel = null;
        this.applyModelLoad(pending.modelJson, pending.requestId);
      }
    } catch (err) {
      this.port.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private applyModelLoad(modelJson: string, requestId: number): void {
    if (!this.nam || this.instanceId < 0) {
      this.pendingModel = { modelJson, requestId };
      return;
    }
    try {
      const success = Boolean(this.nam.loadModel(this.instanceId, modelJson));
      const hasLoudness = success && Boolean(this.nam.hasModelLoudness(this.instanceId));
      const loudnessDb = hasLoudness ? this.nam.getModelLoudness(this.instanceId) : -18;
      // Match standard NAM plugin -18 dB reference loudness when normalize is active
      this.loudnessCompGain = hasLoudness
        ? Math.max(0.12, Math.min(8.0, dbToLinear(-18 - loudnessDb)))
        : 1.0;
      this.port.postMessage({ type: 'modelLoaded', requestId, success, hasLoudness, loudnessDb });
    } catch (err) {
      this.port.postMessage({
        type: 'modelLoaded',
        requestId,
        success: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private onMessage(msg: WorkletInMsg): void {
    switch (msg.type) {
      case 'loadModel':
        this.applyModelLoad(msg.modelJson, msg.requestId);
        break;
      case 'unloadModel':
        if (this.nam && this.instanceId >= 0) {
          this.nam.unloadModel(this.instanceId);
        }
        this.loudnessCompGain = 1.0;
        break;
      case 'setParams':
        this.enabled = msg.enabled;
        this.inputGain = dbToLinear(Math.max(-24, Math.min(24, msg.inputDb)));
        this.outputGain = dbToLinear(Math.max(-24, Math.min(24, msg.outputDb)));
        this.normalize = msg.normalize;
        this.gateThresholdLin = msg.gateThresholdDb <= -79 ? 0 : dbToLinear(msg.gateThresholdDb);
        break;
      case 'reset':
        if (this.nam && this.instanceId >= 0) {
          this.nam.reset(this.instanceId);
        }
        break;
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0]?.[0];
    const output = outputs[0]?.[0];
    if (!output) return true;
    if (!input) {
      output.fill(0);
      return true;
    }

    const n = input.length;
    if (!this.enabled || !this.nam || this.instanceId < 0 || !this.nam.hasModel(this.instanceId)) {
      output.set(input);
      return true;
    }

    if (this.inScratch.length < n) {
      this.inScratch = new Float32Array(n);
      this.outScratch = new Float32Array(n);
      this.nam.setMaxBufferSize(n);
    }

    const inView = n === this.inScratch.length ? this.inScratch : this.inScratch.subarray(0, n);
    const outView = n === this.outScratch.length ? this.outScratch : this.outScratch.subarray(0, n);

    // Apply input gain + optional soft noise gate before neural amp capture
    const gateThr = this.gateThresholdLin;
    for (let i = 0; i < n; i++) {
      let s = input[i]! * this.inputGain;
      if (gateThr > 0) {
        const abs = Math.abs(s);
        this.gateEnv = abs > this.gateEnv ? 0.25 * abs + 0.75 * this.gateEnv : 0.996 * this.gateEnv;
        const gateGain = this.gateEnv >= gateThr ? 1 : (this.gateEnv / gateThr) * (this.gateEnv / gateThr);
        s *= gateGain;
      }
      inView[i] = s;
    }

    this.nam.process(this.instanceId, inView, outView);

    const totalOut = this.outputGain * (this.normalize ? this.loudnessCompGain : 1.0);
    for (let i = 0; i < n; i++) {
      const y = outView[i]! * totalOut;
      output[i] = Number.isFinite(y) ? Math.max(-2.5, Math.min(2.5, y)) : 0;
    }

    return true;
  }
}

registerProcessor('nam-audio-processor', NamAudioWorkletProcessor);
