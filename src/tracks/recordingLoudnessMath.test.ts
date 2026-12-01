import { describe, expect, it } from 'vitest';
import {
  computeActivePercentileRms,
  computeBalancedRecordingGains,
  RecordingLoudnessObserver,
  rmsToDbfs,
} from './recordingLoudnessMath';

describe('recordingLoudnessMath', () => {
  it('detects when a high-gain amp sim is way louder than the backing track and lowers guitar gain', () => {
    const rec = computeBalancedRecordingGains({
      rawGuitarRms: 0.42,
      rawBackingRms: 0.12,
      currentGuitarGain: 1.0,
      currentBackingGain: 1.0,
    });

    expect(rec).not.toBeNull();
    expect(rec!.status).toBe('guitar-loud');
    expect(rec!.currentDiffDb).toBeGreaterThan(9);
    // Recommended recorded guitar should sit roughly +1.5 dB over recommended backing track
    const resultingGuitar = 0.42 * rec!.recommendedGuitarGain;
    const resultingBacking = 0.12 * rec!.recommendedBackingGain;
    const resultingDiffDb = rmsToDbfs(resultingGuitar) - rmsToDbfs(resultingBacking);
    expect(resultingDiffDb).toBeGreaterThan(0.5);
    expect(resultingDiffDb).toBeLessThan(2.5);
    expect(rec!.recommendedGuitarGain).toBeLessThan(0.5);
  });

  it('detects when guitar is too quiet and boosts guitar gain (and trims backing if needed)', () => {
    const rec = computeBalancedRecordingGains({
      rawGuitarRms: 0.04,
      rawBackingRms: 0.18,
      currentGuitarGain: 1.0,
      currentBackingGain: 1.0,
    });

    expect(rec).not.toBeNull();
    expect(rec!.status).toBe('guitar-quiet');
    expect(rec!.recommendedGuitarGain).toBe(1.5);
    expect(rec!.recommendedBackingGain).toBeLessThan(0.6);
  });

  it('reports balanced when recorded guitar already sits slightly forward of the backing track', () => {
    const rec = computeBalancedRecordingGains({
      rawGuitarRms: 0.21,
      rawBackingRms: 0.18,
      currentGuitarGain: 1.0,
      currentBackingGain: 1.0,
    });

    expect(rec).not.toBeNull();
    expect(rec!.status).toBe('balanced');
    expect(Math.abs(rec!.currentDiffDb - 1.3)).toBeLessThan(0.5);
  });

  it('ignores silence and requires enough active frames before producing a recommendation', () => {
    const observer = new RecordingLoudnessObserver(40, 10);
    for (let i = 0; i < 20; i += 1) {
      observer.push(0.001, 0.002); // below noise floor
    }
    expect(observer.evaluate(1.0, 1.0)).toBeNull();

    for (let i = 0; i < 12; i += 1) {
      observer.push(0.35, 0.14);
    }
    const rec = observer.evaluate(1.0, 1.0);
    expect(rec).not.toBeNull();
    expect(rec!.status).toBe('guitar-loud');
    expect(rec!.recommendedGuitarGain).toBeLessThan(0.65);
  });

  it('computes 75th-percentile active RMS ignoring silence gaps', () => {
    const samples = [0.0, 0.002, 0.05, 0.1, 0.2, 0.25, 0.3];
    expect(computeActivePercentileRms(samples, 0.75)).toBe(0.25);
  });
});
