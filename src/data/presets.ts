import type { Workout } from '../domain/types';
import { EXERCISE_MAP } from './exercises';
import { SONG_MAP } from './songs';
import { songToBlock, templateToBlock } from '../domain/progress';

/** Ready-to-run custom workout presets the user can launch immediately or clone/edit. */
export function createDefaultCustomWorkouts(): Workout[] {
  const caged = EXERCISE_MAP.get('warmup-caged-eminor')!;
  const gallop = EXERCISE_MAP.get('tech-nwobhm-gallop')!;
  const legato = EXERCISE_MAP.get('tech-gshape-legato')!;
  const bends = EXERCISE_MAP.get('tech-unison-bends')!;
  const seek = SONG_MAP.get('seek-and-destroy')!;

  return [
    {
      id: 'preset-classic-daily',
      name: 'My Classic Daily Routine',
      description: 'CAGED @ 210 BPM → Gallop → G-Shape Legato → Unison Bends → Seek & Destroy (all 10m defaults).',
      isPinned: true,
      blocks: [
        templateToBlock(caged, 'full'),
        templateToBlock(gallop, 'full'),
        templateToBlock(legato, 'full'),
        templateToBlock(bends, 'full'),
        songToBlock(seek, 'rhythm', undefined, 15),
      ],
      updatedAt: new Date().toISOString(),
    },
  ];
}
