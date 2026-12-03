import type { RhythmPatternId } from './rhythm';

export type ExerciseTabId =
  | 'gallop-sync'
  | 'call-response'
  | 'open-chords'
  | 'bending'
  | 'legato'
  | 'caged-shapes'
  | 'scale-heatmap';

export interface InteractiveExerciseSpec {
  readonly id: ExerciseTabId;
  readonly label: string;
  readonly icon: string;
  readonly description: string;
}

export const DEFAULT_EXERCISE_TAB: ExerciseTabId = 'gallop-sync';

/**
 * Canonical ordered list of all standalone interactive exercises available under Practice -> Exercises.
 */
export const INTERACTIVE_EXERCISES: readonly InteractiveExerciseSpec[] = [
  {
    id: 'gallop-sync',
    label: 'Gallop & Rhythm Sync',
    icon: 'graphic_eq',
    description: 'Real-time onset detection for gallops, reverse gallops, downpicking, and 16ths.',
  },
  {
    id: 'call-response',
    label: 'Call & Response',
    icon: 'hearing',
    description: 'Listen to a 1–2 bar rhythmic guitar motif and echo it back with millisecond timing grading.',
  },
  {
    id: 'open-chords',
    label: 'Open Chords',
    icon: 'music_note',
    description: 'Minimalistic open-chord progressions in beat with a metronome, live fretboard feedback, and auto-speed ramp.',
  },
  {
    id: 'bending',
    label: 'Bend Intonation',
    icon: 'show_chart',
    description: 'Live cent-accurate pitch tracker for regular and unison guitar bends.',
  },
  {
    id: 'legato',
    label: 'Legato Practice',
    icon: 'waves',
    description: 'Hammer-on, pull-off, trill, and 3NPS legato purity and speed trainer.',
  },
  {
    id: 'caged-shapes',
    label: 'CAGED Shapes',
    icon: 'view_module',
    description: 'Interactive 5-shape C → A → G → E → D fretboard stepper with live pitch recognition.',
  },
  {
    id: 'scale-heatmap',
    label: 'Scale Heatmap',
    icon: 'local_fire_department',
    description: 'Free-play live pitch density heatmap across the full neck or any CAGED box.',
  },
];

const EXERCISE_TAB_ALIASES: Readonly<Record<string, ExerciseTabId>> = {
  'gallop-sync': 'gallop-sync',
  gallop: 'gallop-sync',
  rhythm: 'gallop-sync',
  'call-response': 'call-response',
  'call-and-response': 'call-response',
  call: 'call-response',
  'open-chords': 'open-chords',
  chords: 'open-chords',
  'chord-progressions': 'open-chords',
  bending: 'bending',
  bend: 'bending',
  legato: 'legato',
  'caged-shapes': 'caged-shapes',
  'caged-scales': 'caged-shapes',
  caged: 'caged-shapes',
  'scale-heatmap': 'scale-heatmap',
  heatmap: 'scale-heatmap',
};

const VALID_RHYTHM_PATTERNS: ReadonlySet<RhythmPatternId> = new Set([
  'gallop',
  'reverse-gallop',
  'downpicking',
  'sixteenths',
]);

/**
 * Parses a `?tab=` query parameter into a valid `ExerciseTabId`, supporting legacy aliases.
 */
export function parseExerciseTabParam(value: string | null): ExerciseTabId {
  if (!value) return DEFAULT_EXERCISE_TAB;
  const normalized = value.trim().toLowerCase();
  return EXERCISE_TAB_ALIASES[normalized] ?? DEFAULT_EXERCISE_TAB;
}

/**
 * Parses a `?pattern=` query parameter into a valid `RhythmPatternId`.
 */
export function parseRhythmPatternParam(value: string | null): RhythmPatternId {
  if (!value) return 'gallop';
  const normalized = value.trim().toLowerCase() as RhythmPatternId;
  return VALID_RHYTHM_PATTERNS.has(normalized) ? normalized : 'gallop';
}
