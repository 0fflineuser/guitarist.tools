import { describe, expect, it } from 'vitest';
import { DI_SAMPLE_ZONES, selectDiSample } from './guitarSampleBank';

describe('guitarSampleBank', () => {
  it('selects exact unshifted pitch zone for open low E and cycles 4 genuine round robins', () => {
    const picks = [0, 1, 2, 3, 4].map((i) => selectDiSample(40, i, false));
    expect(picks.map((p) => p.fileName)).toEqual([
      'm40_rr1.flac',
      'm40_rr2.flac',
      'm40_rr3.flac',
      'm40_rr4.flac',
      'm40_rr1.flac',
    ]);
    expect(picks[0]!.playbackRate).toBeCloseTo(1.0, 6);
    expect(picks[0]!.semitoneOffset).toBe(0);
  });

  it('keeps pitch-shift offset within 2 semitones across Standard E guitar range E2..E5', () => {
    for (let midi = 40; midi <= 76; midi++) {
      const sel = selectDiSample(midi, 0, false);
      expect(Math.abs(sel.semitoneOffset)).toBeLessThanOrEqual(2);
      expect(sel.playbackRate).toBeCloseTo(Math.pow(2, sel.semitoneOffset / 12), 6);
    }
  });

  it('selects a distinct neighbor zone for stereo double-tracking when within 3 semitones', () => {
    const left = selectDiSample(40, 0, false);
    const right = selectDiSample(40, 0, true);
    expect(left.zoneMidi).toBe(40);
    expect(right.zoneMidi).toBe(41);
    expect(right.fileName).not.toBe(left.fileName);
    expect(right.playbackRate).toBeCloseTo(Math.pow(2, -1 / 12), 6);
  });

  it('covers all 16 ascending MIDI zones cleanly', () => {
    expect(DI_SAMPLE_ZONES.length).toBe(16);
    for (let i = 1; i < DI_SAMPLE_ZONES.length; i++) {
      expect(DI_SAMPLE_ZONES[i]!.midi).toBeGreaterThan(DI_SAMPLE_ZONES[i - 1]!.midi);
    }
  });
});
