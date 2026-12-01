import { describe, expect, it } from 'vitest';
import { EXERCISE_MAP } from '../data/exercises';
import { getStageById } from '../data/stages';
import { SONG_MAP } from '../data/songs';
import { createInitialPracticeData } from '../state/storage';
import { parseBackup, serializeBackup } from './backup';
import {
  buildDailyStageWorkout,
  getExerciseStats,
  getPracticeStreak,
  getStageProgress,
} from './progress';

describe('focused mastery progression and backup', () => {
  it('should default Stage 1 warm-up and 3 techniques to 10 minutes each in full mode', () => {
    const data = createInitialPracticeData();
    const stage = getStageById('stage-1');
    const song = SONG_MAP.get('seek-and-destroy');
    const workout = buildDailyStageWorkout(stage, data, EXERCISE_MAP, song);

    expect(workout.blocks).toHaveLength(5);
    expect(workout.blocks[0]?.durationMin).toBe(10);
    expect(workout.blocks[1]?.durationMin).toBe(10);
    expect(workout.blocks[2]?.durationMin).toBe(10);
    expect(workout.blocks[3]?.durationMin).toBe(10);
  });

  it('should mark Stage 1 ready to graduate only when all 3 techniques reach graduation BPM', () => {
    const stage = getStageById('stage-1');
    const partial = getStageProgress(stage, EXERCISE_MAP, [
      { id: '1', exerciseId: 'tech-nwobhm-gallop', bpm: 170, subdivision: 4, dateIso: '2026-11-20T10:00:00Z' },
      { id: '2', exerciseId: 'tech-gshape-legato', bpm: 110, subdivision: 2, dateIso: '2026-11-20T10:00:00Z' },
    ]);
    expect(partial.completedCount).toBe(1);
    expect(partial.isReadyToGraduate).toBe(false);

    const graduated = getStageProgress(stage, EXERCISE_MAP, [
      { id: '1', exerciseId: 'tech-nwobhm-gallop', bpm: 165, subdivision: 4, dateIso: '2026-11-20T10:00:00Z' },
      { id: '2', exerciseId: 'tech-gshape-legato', bpm: 130, subdivision: 2, dateIso: '2026-11-21T10:00:00Z' },
      { id: '3', exerciseId: 'tech-unison-bends', bpm: 120, subdivision: 2, dateIso: '2026-11-22T10:00:00Z' },
    ]);
    expect(graduated.completedCount).toBe(3);
    expect(graduated.isReadyToGraduate).toBe(true);
  });

  it('should compute BPM personal best and consecutive-day streak accurately', () => {
    const stats = getExerciseStats('tech-nwobhm-gallop', [
      { id: 'a', exerciseId: 'tech-nwobhm-gallop', bpm: 135, subdivision: 4, dateIso: '2026-11-20T10:00:00Z' },
      { id: 'b', exerciseId: 'tech-nwobhm-gallop', bpm: 150, subdivision: 4, dateIso: '2026-11-22T10:00:00Z' },
      { id: 'c', exerciseId: 'tech-nwobhm-gallop', bpm: 145, subdivision: 4, dateIso: '2026-11-23T10:00:00Z' },
    ]);
    expect(stats.bestBpm).toBe(150);
    expect(stats.latestBpm).toBe(145);

    const streak = getPracticeStreak(
      [
        { id: 's1', workoutId: 'w', workoutName: 'W', dateIso: '2026-11-24T12:00:00Z', durationSec: 1800, completedBlockIds: [] },
        { id: 's2', workoutId: 'w', workoutName: 'W', dateIso: '2026-11-23T12:00:00Z', durationSec: 1800, completedBlockIds: [] },
        { id: 's3', workoutId: 'w', workoutName: 'W', dateIso: '2026-11-21T12:00:00Z', durationSec: 1800, completedBlockIds: [] },
      ],
      new Date('2026-11-24T15:00:00Z'),
    );
    expect(streak).toBe(2);

    // Late-evening local session whose UTC timestamp rolls into the next calendar day
    const localEvening = new Date(2026, 10, 30, 22, 40, 0);
    const lateStreak = getPracticeStreak(
      [
        {
          id: 's-late',
          workoutId: 'w',
          workoutName: 'W',
          dateIso: localEvening.toISOString(),
          durationSec: 600,
          completedBlockIds: ['b1'],
        },
      ],
      localEvening,
    );
    expect(lateStreak).toBe(1);
  });

  it('should roundtrip JSON backups and reject malformed payloads safely', () => {
    const initial = createInitialPracticeData();
    initial.lastBpmByExercise['tech-nwobhm-gallop'] = 155;
    initial.songProgress['seek-and-destroy'] = {
      rhythmStatus: 'learning',
      soloStatus: 'not-started',
      rhythmTab: 'A|--0-0-7-8-7--|',
    };

    const raw = serializeBackup(initial);
    const parsed = parseBackup(raw, createInitialPracticeData());
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.lastBpmByExercise['tech-nwobhm-gallop']).toBe(155);
      expect(parsed.data.songProgress['seek-and-destroy']?.rhythmTab).toBe('A|--0-0-7-8-7--|');
    }

    const bad = parseBackup('{"not":"valid"}', createInitialPracticeData());
    expect(bad.ok).toBe(false);
  });
});
