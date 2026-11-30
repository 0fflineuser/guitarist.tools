import { describe, expect, it } from 'vitest';
import { computeMasterWaveformPeaks } from './audioWaveforms';
import type { StemMetadata } from './types';

function makeStem(id: string, isSub = false): StemMetadata {
  return {
    id,
    label: id,
    group: 'main',
    filename: `${id}.mp3`,
    format: 'mp3',
    size_bytes: 1024,
    is_experimental: false,
    is_sub_stem: isSub,
    parent_stem: isSub ? 'guitar' : null,
  };
}

describe('computeMasterWaveformPeaks', () => {
  it('blends active stems into a normalized full-song waveform without double-counting split guitar', () => {
    const stems = [
      makeStem('drums'),
      makeStem('guitar'),
      makeStem('lead_guitar', true),
      makeStem('rhythm_guitar', true),
    ];
    const waveforms = {
      drums: new Float32Array([0.2, 0.8, 0.1, 0.4]),
      guitar: new Float32Array([1.0, 0.0, 0.0, 0.0]),
      lead_guitar: new Float32Array([0.0, 0.2, 0.9, 0.1]),
      rhythm_guitar: new Float32Array([0.1, 0.2, 0.3, 0.6]),
    };

    // Split mode excludes parent `guitar`, so index 0 should stay low while index 2 peaks
    const splitMaster = computeMasterWaveformPeaks(waveforms, stems, 'split', true);
    expect(splitMaster).toBeDefined();
    expect(splitMaster!.length).toBe(4);
    expect(splitMaster![0]!).toBeLessThan(0.35);
    expect(Math.max(...Array.from(splitMaster!))).toBeCloseTo(1, 5);

    // Combined mode excludes sub-stems and includes parent `guitar` (strong at index 0)
    const combinedMaster = computeMasterWaveformPeaks(waveforms, stems, 'combined', true);
    expect(combinedMaster).toBeDefined();
    expect(combinedMaster![0]!).toBeGreaterThan(0.7);
  });
});
