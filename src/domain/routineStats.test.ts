import { describe, expect, it } from 'vitest';
import {
  buildAllRoutineStats,
  formatLoggedDuration,
  getRoutinePlayStats,
  getTotalPracticeSeconds,
  getWorkoutExactDurationMin,
} from './routineStats';
import { createBlockFromPresetId, HIGH_LEVEL_EXERCISE_PRESETS } from './routineWidgets';
import type { SessionRecord, Workout } from './types';

function makeWorkout(id: string, name: string, durations: number[]): Workout {
  return {
    id,
    name,
    description: 'Test routine',
    source: 'voice',
    updatedAt: '2026-11-30T10:00:00.000Z',
    blocks: durations.map((durationMin, idx) => ({
      ...createBlockFromPresetId('galloping')!,
      id: `${id}-b${idx}`,
      durationMin,
    })),
  };
}

describe('routineStats and high-level exercise presets', () => {
  it('should compute exact workout duration across all exercise blocks', () => {
    const workout = makeWorkout('w1', 'Metal Drill', [10, 12, 15]);
    expect(getWorkoutExactDurationMin(workout)).toBe(37);
  });

  it('should aggregate play counts, logged time, and archived routines accurately', () => {
    const w1 = makeWorkout('w1', 'CAGED & Gallop', [10, 10]);
    const w2 = makeWorkout('w2', 'Legato & Bends', [15]);
    const sessions: SessionRecord[] = [
      {
        id: 's1',
        workoutId: 'w1',
        workoutName: 'CAGED & Gallop',
        dateIso: '2026-11-28T10:00:00.000Z',
        durationSec: 1200,
        completedBlockIds: ['w1-b0', 'w1-b1'],
      },
      {
        id: 's2',
        workoutId: 'w1',
        workoutName: 'CAGED & Gallop',
        dateIso: '2026-11-30T12:00:00.000Z',
        durationSec: 1320,
        completedBlockIds: ['w1-b0', 'w1-b1'],
      },
      {
        id: 's3',
        workoutId: 'deleted-routine',
        workoutName: 'Old Warmup',
        dateIso: '2026-11-25T09:00:00.000Z',
        durationSec: 900,
        completedBlockIds: ['x1'],
      },
    ];

    const w1Stats = getRoutinePlayStats('w1', sessions);
    expect(w1Stats.playCount).toBe(2);
    expect(w1Stats.totalLoggedSec).toBe(2520);
    expect(w1Stats.lastPlayedIso).toBe('2026-11-30T12:00:00.000Z');

    const allStats = buildAllRoutineStats([w1, w2], sessions);
    expect(allStats.map((r) => r.workoutId)).toEqual(['w1', 'deleted-routine', 'w2']);
    expect(allStats[0]?.exactDurationMin).toBe(20);
    expect(allStats[1]?.source).toBe('archived');
    expect(allStats[2]?.playCount).toBe(0);
    expect(getTotalPracticeSeconds(sessions)).toBe(3420);
    expect(formatLoggedDuration(3900)).toBe('1h 5m');
    expect(formatLoggedDuration(900)).toBe('15m');
  });

  it('should provide all 7 high-level Exercise Library presets with configured widgets', () => {
    expect(HIGH_LEVEL_EXERCISE_PRESETS.map((p) => p.label)).toEqual([
      'CAGED',
      'CAGED Shapes',
      'CAGED Heatmap',
      'Galloping',
      'Legato',
      'Bending',
      'Song',
    ]);

    const heatmap = createBlockFromPresetId('caged-heatmap');
    expect(heatmap?.widget).toMatchObject({ type: 'caged', drillMode: 'heatmap' });

    const song = createBlockFromPresetId('song');
    expect(song?.widget).toMatchObject({ type: 'song', playbackRate: 1 });
  });
});
