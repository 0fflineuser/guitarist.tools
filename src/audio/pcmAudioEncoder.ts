/**
 * Pure PCM audio encoding and live transcript merging helpers for Gemini Live API
 * (`audio/pcm;rate=16000`) and WAV fallback (`audio/wav`).
 */

export const GEMINI_PCM_SAMPLE_RATE = 16000;

/** Computes normalized peak amplitude (0..1) for visual microphone level feedback. */
export function computePcmPeak(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const abs = Math.abs(samples[i] ?? 0);
    if (abs > peak) peak = abs;
  }
  return Math.min(1, peak);
}

/** Downsamples mono Float32 samples to 16-bit signed little-endian PCM at `targetSampleRate`. */
export function downsampleFloat32ToInt16Pcm(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate = GEMINI_PCM_SAMPLE_RATE,
): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  if (inputSampleRate <= 0 || targetSampleRate <= 0) return new Int16Array(0);

  if (Math.abs(inputSampleRate - targetSampleRate) < 1) {
    const direct = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, input[i] ?? 0));
      direct[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    }
    return direct;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const result = new Int16Array(outputLength);

  for (let outIdx = 0; outIdx < outputLength; outIdx += 1) {
    const start = Math.floor(outIdx * ratio);
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((outIdx + 1) * ratio)));
    let sum = 0;
    for (let i = start; i < end; i += 1) {
      sum += input[i] ?? 0;
    }
    const avg = sum / (end - start);
    const clamped = Math.max(-1, Math.min(1, avg));
    result[outIdx] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return result;
}

/** Encodes raw bytes into base64 without overflowing call stacks on large buffers. */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Encodes a 16-bit little-endian PCM Int16Array to base64 for Gemini Live `realtimeInput`. */
export function encodeInt16PcmToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  return uint8ArrayToBase64(bytes);
}

/** Encodes one or more 16-bit mono PCM chunks into a standard RIFF WAV (`audio/wav`) Blob. */
export function encodeInt16PcmToWavBlob(
  chunks: readonly Int16Array[],
  sampleRate = GEMINI_PCM_SAMPLE_RATE,
): Blob {
  let totalSamples = 0;
  for (const chunk of chunks) {
    totalSamples += chunk.length;
  }

  const dataByteLength = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let byteOffset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i += 1) {
      view.setInt16(byteOffset, chunk[i] ?? 0, true);
      byteOffset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Merges a streamed Gemini Live `inputTranscription.text` fragment into the accumulated transcript,
 * avoiding double spaces or duplicated prefixes when servers send cumulative fragments.
 */
export function mergeLiveTranscriptFragment(existing: string, fragment: string): string {
  const cleanFragment = fragment.replace(/\s+/g, ' ');
  if (!cleanFragment.trim()) return existing;
  if (!existing) return cleanFragment.trimStart();

  const trimmedExisting = existing.trim();
  const trimmedFragment = cleanFragment.trim();

  // Some server revisions re-send the full utterance prefix instead of pure deltas
  if (trimmedFragment.toLowerCase().startsWith(trimmedExisting.toLowerCase())) {
    return trimmedFragment;
  }

  // Pure delta fragment: preserve natural spacing around punctuation
  if (/^[,.;:!?']/.test(trimmedFragment) || existing.endsWith(' ') || cleanFragment.startsWith(' ')) {
    return `${existing}${cleanFragment}`.replace(/\s+/g, ' ').trimStart();
  }
  return `${trimmedExisting} ${trimmedFragment}`;
}
