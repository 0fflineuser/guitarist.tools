import { describe, expect, it } from 'vitest';
import {
  computePcmPeak,
  downsampleFloat32ToInt16Pcm,
  encodeInt16PcmToBase64,
  encodeInt16PcmToWavBlob,
  mergeLiveTranscriptFragment,
} from './pcmAudioEncoder';

describe('pcmAudioEncoder', () => {
  it('should downsample 48kHz Float32 audio into 16kHz 16-bit PCM cleanly', () => {
    const input = new Float32Array(480);
    input.fill(0.5);

    const pcm = downsampleFloat32ToInt16Pcm(input, 48000, 16000);

    expect(pcm.length).toBe(160);
    expect(pcm[0]).toBeGreaterThan(16000);
    expect(pcm[0]).toBeLessThan(16600);
  });

  it('should encode valid RIFF WAVE header and PCM payload for audio/wav', async () => {
    const chunk1 = new Int16Array([0, 1000, -1000]);
    const chunk2 = new Int16Array([500, -500]);
    const blob = encodeInt16PcmToWavBlob([chunk1, chunk2], 16000);

    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44 + 5 * 2);

    const buf = await blob.arrayBuffer();
    const view = new DataView(buf);
    const riff = String.fromCharCode(
      view.getUint8(0),
      view.getUint8(1),
      view.getUint8(2),
      view.getUint8(3),
    );
    const wave = String.fromCharCode(
      view.getUint8(8),
      view.getUint8(9),
      view.getUint8(10),
      view.getUint8(11),
    );
    expect(riff).toBe('RIFF');
    expect(wave).toBe('WAVE');
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getInt16(46, true)).toBe(1000);
  });

  it('should encode Int16 PCM chunks to non-empty base64 and compute amplitude peaks', () => {
    const base64 = encodeInt16PcmToBase64(new Int16Array([100, -100, 32767]));
    expect(base64.length).toBeGreaterThan(0);
    expect(computePcmPeak(new Float32Array([-0.2, 0.75, -0.4]))).toBeCloseTo(0.75, 5);
  });

  it('should merge incremental deltas, punctuation, and cumulative prefixes cleanly', () => {
    let acc = '';
    acc = mergeLiveTranscriptFragment(acc, '10 minutes');
    acc = mergeLiveTranscriptFragment(acc, 'of CAGED heatmap');
    acc = mergeLiveTranscriptFragment(acc, ', then 10 minutes of gallop');
    expect(acc).toBe('10 minutes of CAGED heatmap, then 10 minutes of gallop');

    const cumulative = mergeLiveTranscriptFragment(
      '10 minutes of CAGED',
      '10 minutes of CAGED heatmap in A minor',
    );
    expect(cumulative).toBe('10 minutes of CAGED heatmap in A minor');
  });
});
