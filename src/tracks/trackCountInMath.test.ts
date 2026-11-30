import { describe, expect, it } from 'vitest';
import type { EffectiveBeat } from './beatMapMath';
import { buildCountInPlan, getCountInLiveState } from './trackCountInMath';

function makeBeat(time: number, localBpm: number, beatsPerBar: number, barIndex: number): EffectiveBeat {
  return {
    time,
    beatInBar: 1,
    barIndex,
    isDownbeat: true,
    localBpm,
    beatsPerBar,
  };
}

describe('trackCountInMath', () => {
  it('derives tempo and meter from the beat map near the playback start position', () => {
    const beats: EffectiveBeat[] = [
      makeBeat(0, 100, 4, 0),
      makeBeat(12, 150, 3, 5),
    ];

    const plan = buildCountInPlan(beats, 12.1);
    expect(plan).not.toBeNull();
    expect(plan!.bpm).toBe(150);
    expect(plan!.beatsPerBar).toBe(3);
    expect(plan!.totalBeats).toBe(3);
    expect(plan!.beatDurationSec).toBeCloseTo(0.4, 5);
    expect(plan!.totalDurationSec).toBeCloseTo(1.2, 5);
    expect(plan!.clicks.map((c) => c.isAccent)).toEqual([true, false, false]);
  });

  it('falls back cleanly to song median BPM or 120 BPM 4/4 when no beat map exists', () => {
    const withFallback = buildCountInPlan([], 0, 136, 4);
    expect(withFallback!.bpm).toBe(136);
    expect(withFallback!.totalBeats).toBe(4);

    const defaultPlan = buildCountInPlan([], 0);
    expect(defaultPlan!.bpm).toBe(120);
    expect(defaultPlan!.beatsPerBar).toBe(4);
    expect(defaultPlan!.totalDurationSec).toBeCloseTo(2.0, 5);
  });

  it('tracks active count-in beat numbers and clears once song start arrives', () => {
    const plan = buildCountInPlan([], 0, 120, 4)!; // 0.5s per beat, 2.0s total
    const startAt = 10.0;

    expect(getCountInLiveState(10.05, startAt, plan)).toMatchObject({
      currentBeat: 1,
      beatsPerBar: 4,
      beatsRemaining: 4,
    });
    expect(getCountInLiveState(11.1, startAt, plan)).toMatchObject({
      currentBeat: 3,
      beatsPerBar: 4,
      beatsRemaining: 2,
    });
    expect(getCountInLiveState(11.8, startAt, plan)).toMatchObject({
      currentBeat: 4,
      beatsPerBar: 4,
      beatsRemaining: 1,
    });
    expect(getCountInLiveState(12.01, startAt, plan)).toBeNull();
  });
});
