import type { MasteryStage } from '../domain/types';

/**
 * Focused Mastery Curriculum: strictly 3 core techniques per stage,
 * practiced daily until hitting graduation BPM benchmarks.
 */
export const MASTERY_STAGES: readonly MasteryStage[] = [
  {
    id: 'stage-1',
    stageNumber: 1,
    title: 'Iron Foundation',
    tagline: 'Gallop · G-Shape Legato · Unison Bends',
    focusSummary:
      'Lock in your core 3 daily techniques — NWOBHM galloping, G-shape minor pentatonic legato, and Run to the Hills unison bends — until clean and effortless at target speed.',
    warmupExerciseId: 'warmup-caged-eminor',
    techniqueIds: ['tech-nwobhm-gallop', 'tech-gshape-legato', 'tech-unison-bends'],
    songPhaseLabel: 'Phase A: For Whom the Bell Tolls → Seek & Destroy → Enter Sandman → Run to the Hills',
  },
  {
    id: 'stage-2',
    stageNumber: 2,
    title: 'Thrash Engine & Blues Voice',
    tagline: 'Downpicking · 16th Alt Picking · Blues Vibrato',
    focusSummary:
      'Build Metallica-grade palm-muted downpicking stamina, cross-string 16th-note alternate picking sync, and singing B.B. King / Gary Moore vibrato.',
    warmupExerciseId: 'warmup-caged-ablues',
    techniqueIds: ['tech-metallica-downpicking', 'tech-16th-alt-picking', 'tech-blues-vibrato'],
    songPhaseLabel: 'Phase B: The Trooper → 2 Minutes to Midnight → Fade to Black → Wasted Years',
  },
  {
    id: 'stage-3',
    stageNumber: 3,
    title: 'High-Speed Metal & Fretboard Fluency',
    tagline: '212 BPM Downpicking · 3NPS Legato · Chord-Tone Soloing',
    focusSummary:
      'Push downpicking past 200 BPM into Master of Puppets territory, unleash 3NPS legato cascades, and target chord tones seamlessly across all 5 CAGED positions.',
    warmupExerciseId: 'warmup-caged-sequences',
    techniqueIds: ['tech-peak-downpicking', 'tech-3nps-legato', 'tech-chord-tone-soloing'],
    songPhaseLabel: 'Phase C: Creeping Death → Hallowed Be Thy Name',
  },
  {
    id: 'stage-4',
    stageNumber: 4,
    title: 'Shred Mechanics & Full-Song Mastery',
    tagline: 'Speed Bursts · Lead Articulation · Solo Chaining',
    focusSummary:
      'Polish 16th-note speed bursts, pinch harmonics & 1.5-step bends, and chain complete Iron Maiden & Metallica songs with full solos at 100% original tempo.',
    warmupExerciseId: 'warmup-caged-diagonal',
    techniqueIds: ['tech-speed-bursts', 'tech-lead-articulation', 'tech-solo-chaining'],
    songPhaseLabel: 'Phase C Finale: One → Master of Puppets + Full Blues Showcase',
  },
];

export function getStageById(id: string): MasteryStage {
  return MASTERY_STAGES.find((s) => s.id === id) ?? MASTERY_STAGES[0]!;
}
