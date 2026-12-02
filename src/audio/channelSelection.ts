import { isGuitarInterfaceLabel, pickPreferredAudioInput } from '../tracks/recordingUtils';

export type WebInputChannelMode = 'auto' | 'ch1' | 'ch2' | 'ch1-2' | 'ch3' | 'ch4' | 'ch3-4';

export interface WebChannelOption {
  readonly value: WebInputChannelMode;
  readonly label: string;
}

const VALID_MODES: ReadonlySet<string> = new Set<WebInputChannelMode>([
  'auto',
  'ch1',
  'ch2',
  'ch1-2',
  'ch3',
  'ch4',
  'ch3-4',
]);

const SINGLE_CHANNEL_INDEX: Readonly<Record<string, number>> = {
  ch1: 0,
  ch2: 1,
  ch3: 2,
  ch4: 3,
};

/** Type guard for persisted or UI-supplied Web Audio input channel modes. */
export function isValidWebChannelMode(value: string | null | undefined): value is WebInputChannelMode {
  return typeof value === 'string' && VALID_MODES.has(value);
}

/**
 * Returns input channel options tailored to the interface's detected channel count.
 * 2-channel interfaces (e.g. Focusrite Scarlett Solo / 2i2) expose Auto, Ch 1, Ch 2, and Ch 1–2;
 * 3+ channel interfaces also expose Ch 3–4, Ch 3, and Ch 4.
 */
export function getWebChannelOptions(channelCount: number): readonly WebChannelOption[] {
  const base: WebChannelOption[] = [
    { value: 'auto', label: 'Auto (Strongest Channel)' },
    { value: 'ch1', label: 'Ch 1 Only (Input 1)' },
    { value: 'ch2', label: 'Ch 2 Only (Input 2 / Hi-Z)' },
    { value: 'ch1-2', label: 'Ch 1–2 (Strongest of Pair)' },
  ];
  if (channelCount < 3) return base;
  return [
    ...base,
    { value: 'ch3-4', label: 'Ch 3–4 (Dry DI / Aux Pair)' },
    { value: 'ch3', label: 'Ch 3 Only' },
    { value: 'ch4', label: 'Ch 4 Only' },
  ];
}

/** Computes root-mean-square energy for a time-domain audio buffer. */
export function measureBufferRms(buffer: Float32Array): number {
  if (buffer.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < buffer.length; i++) {
    const s = buffer[i] ?? 0;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / buffer.length);
}

function pickStrongestBuffer(buffers: readonly Float32Array[], indices: readonly number[]): Float32Array {
  let bestBuffer = buffers[indices[0] ?? 0] ?? buffers[0]!;
  let bestRms = -1;
  for (const idx of indices) {
    const candidate = buffers[idx];
    if (!candidate) continue;
    const rms = measureBufferRms(candidate);
    if (rms > bestRms) {
      bestRms = rms;
      bestBuffer = candidate;
    }
  }
  return bestBuffer;
}

/**
 * Selects the active channel buffer without stereo-to-mono downmix halving, so a guitar plugged
 * into Input 2 of a Focusrite Scarlett Solo/2i2 retains 100% amplitude even when Input 1 is silent.
 */
export function selectChannelBuffer(
  buffers: readonly Float32Array[],
  mode: WebInputChannelMode,
): Float32Array {
  if (buffers.length === 0) return new Float32Array(0);
  if (buffers.length === 1) return buffers[0]!;

  const singleIdx = SINGLE_CHANNEL_INDEX[mode];
  if (singleIdx !== undefined) {
    return buffers[Math.min(singleIdx, buffers.length - 1)]!;
  }
  if (mode === 'ch1-2') {
    return pickStrongestBuffer(buffers, [0, 1]);
  }
  if (mode === 'ch3-4' && buffers.length >= 3) {
    return pickStrongestBuffer(buffers, [2, 3]);
  }
  const allIndices = buffers.map((_, idx) => idx);
  return pickStrongestBuffer(buffers, allIndices);
}

/**
 * Extracts a single sample for a multi-channel Web Audio block matching `GuitarOnsetProcessor`.
 * Never averages active and silent channels together.
 */
export function extractWorkletSample(
  channels: readonly (readonly number[] | Float32Array)[],
  index: number,
  mode: WebInputChannelMode,
): number {
  const chCount = channels.length;
  if (chCount === 0) return 0;

  const singleIdx = SINGLE_CHANNEL_INDEX[mode];
  if (singleIdx !== undefined) {
    const ch = channels[Math.min(singleIdx, chCount - 1)];
    return ch?.[index] ?? 0;
  }
  if (mode === 'ch3-4' && chCount >= 3) {
    const c2 = channels[2]?.[index] ?? 0;
    const c3 = channels[3]?.[index] ?? c2;
    return Math.abs(c2) >= Math.abs(c3) ? c2 : c3;
  }
  if (mode === 'ch1-2' && chCount >= 2) {
    const c0 = channels[0]?.[index] ?? 0;
    const c1 = channels[1]?.[index] ?? 0;
    return Math.abs(c0) >= Math.abs(c1) ? c0 : c1;
  }

  let strongest = channels[0]?.[index] ?? 0;
  let maxAbs = Math.abs(strongest);
  const limit = Math.min(chCount, 8);
  for (let ch = 1; ch < limit; ch++) {
    const sample = channels[ch]?.[index] ?? 0;
    const abs = Math.abs(sample);
    if (abs > maxAbs) {
      maxAbs = abs;
      strongest = sample;
    }
  }
  return strongest;
}

/**
 * Pre-selects a connected guitar audio interface (e.g. Focusrite Scarlett/Clarett) when no
 * explicit `deviceId` was provided and browser device labels are already accessible.
 */
export async function resolvePreferredInputDeviceId(explicitDeviceId: string): Promise<string> {
  if (explicitDeviceId) return explicitDeviceId;
  if (!navigator.mediaDevices?.enumerateDevices) return '';
  try {
    const inputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    if (!inputs.some((d) => d.label.trim().length > 0)) return '';
    return pickPreferredAudioInput(inputs);
  } catch {
    return '';
  }
}

/**
 * After `getUserMedia` grants permission, checks whether a dedicated guitar interface (e.g. Focusrite)
 * is present when the initial auto-capture fell back to a built-in laptop mic.
 */
export function findBetterGuitarInterfaceId(
  inputs: readonly MediaDeviceInfo[],
  activeDeviceId: string,
): string | null {
  const preferredId = pickPreferredAudioInput(inputs);
  if (!preferredId || preferredId === activeDeviceId) return null;
  const preferred = inputs.find((d) => d.deviceId === preferredId);
  if (!preferred || !isGuitarInterfaceLabel(preferred.label)) return null;
  const active = inputs.find((d) => d.deviceId === activeDeviceId);
  if (active && isGuitarInterfaceLabel(active.label)) return null;
  return preferredId;
}
