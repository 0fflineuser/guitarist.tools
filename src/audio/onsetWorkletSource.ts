/**
 * Real-time AudioWorkletProcessor source for sample-accurate guitar pick-onset detection.
 * Runs on the dedicated Web Audio rendering thread (128 samples = 2.67ms @ 48kHz)
 * so onset timestamps are sample-accurate (~0.02ms) with zero requestAnimationFrame jitter.
 */
export const ONSET_WORKLET_SOURCE = `
class GuitarOnsetProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.threshold = 0.045;
    this.minDebounceSec = 0.045;
    this.channelMode = 'auto'; // 'auto' | 'ch1-2' | 'ch3-4'

    this.hpPrevX = 0;
    this.hpPrevY = 0;
    this.fastEnv = 0;
    this.slowEnv = 0;
    this.lastAttackSample = -1000000;
    this.sampleCounter = 0;
    this.frameBlocks = 0;
    this.accSumSq = 0;
    this.accSamples = 0;
    this.accPeak = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (typeof msg.threshold === 'number') this.threshold = msg.threshold;
      if (typeof msg.minDebounceSec === 'number') this.minDebounceSec = msg.minDebounceSec;
      if (typeof msg.channelMode === 'string') this.channelMode = msg.channelMode;
    };
  }

  readSample(input, index) {
    const chCount = input.length;
    if (chCount === 0) return 0;
    if (this.channelMode === 'ch3-4' && chCount >= 3) {
      const c2 = input[2] ? input[2][index] : 0;
      const c3 = input[3] ? input[3][index] : c2;
      return (c2 + c3) * 0.5;
    }
    if (this.channelMode === 'ch1-2' && chCount >= 2) {
      return ((input[0][index] || 0) + (input[1][index] || 0)) * 0.5;
    }
    return input[0][index] || 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) return true;

    const blockLen = input[0].length;
    const sr = sampleRate;
    const fastCoeff = Math.exp(-1 / (sr * 0.002));
    const slowCoeff = Math.exp(-1 / (sr * 0.042));
    const minDebounceSamples = Math.round(this.minDebounceSec * sr);

    for (let i = 0; i < blockLen; i++) {
      const x = this.readSample(input, i);
      const absX = x < 0 ? -x : x;
      this.accSumSq += x * x;
      this.accSamples++;
      if (absX > this.accPeak) this.accPeak = absX;

      // High-pass filter (~750Hz) emphasizes crisp pick transients even on distorted palm mutes
      const hp = 0.88 * (this.hpPrevY + x - this.hpPrevX);
      this.hpPrevX = x;
      this.hpPrevY = hp;
      const rect = Math.max(absX, Math.abs(hp) * 1.15);

      this.fastEnv = fastCoeff * this.fastEnv + (1 - fastCoeff) * rect;
      this.slowEnv = slowCoeff * this.slowEnv + (1 - slowCoeff) * rect;

      const globalSample = this.sampleCounter + i;
      const isAboveGate = this.fastEnv >= this.threshold;
      const isSharpRise = this.fastEnv > this.slowEnv * 1.42;
      const isDebounced = globalSample - this.lastAttackSample >= minDebounceSamples;

      if (isAboveGate && isSharpRise && isDebounced) {
        this.lastAttackSample = globalSample;
        const exactTime = currentTime + i / sr;
        const strength = Math.min(1, this.fastEnv / Math.max(this.threshold * 2.5, 0.1));
        this.port.postMessage({ type: 'attack', audioTime: exactTime, strength });
      }
    }

    this.sampleCounter += blockLen;
    this.frameBlocks++;

    // Post waveform envelope ~90 times/sec (every 4 blocks @ 48kHz = 10.7ms)
    if (this.frameBlocks >= 4) {
      const rms = Math.sqrt(this.accSumSq / Math.max(1, this.accSamples));
      this.port.postMessage({
        type: 'frame',
        rms,
        peak: this.accPeak,
        audioTime: currentTime + blockLen / sr,
      });
      this.frameBlocks = 0;
      this.accSumSq = 0;
      this.accSamples = 0;
      this.accPeak = 0;
    }

    return true;
  }
}

registerProcessor('guitar-onset-processor', GuitarOnsetProcessor);
`;
