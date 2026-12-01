import type {
  BpmLogEntry,
  ExerciseTemplate,
  MasteryStage,
  PracticeData,
  RoutineLength,
  SessionRecord,
  SongItem,
  Workout,
  WorkoutBlock,
} from './types';

export interface ExerciseBpmStats {
  latestBpm: number | null;
  bestBpm: number | null;
  logCount: number;
  history: BpmLogEntry[];
}

export interface StageTechniqueProgress {
  exercise: ExerciseTemplate;
  bestBpm: number;
  targetBpm: number;
  percent: number;
  isGraduated: boolean;
}

export interface StageProgressSummary {
  stage: MasteryStage;
  techniques: StageTechniqueProgress[];
  completedCount: number;
  isReadyToGraduate: boolean;
}

/** Computes latest BPM, personal best, and chronological history for one exercise. */
export function getExerciseStats(exerciseId: string, logs: readonly BpmLogEntry[]): ExerciseBpmStats {
  const history = logs
    .filter((entry) => entry.exerciseId === exerciseId)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  if (history.length === 0) {
    return { latestBpm: null, bestBpm: null, logCount: 0, history: [] };
  }

  let bestBpm = history[0]!.bpm;
  for (const entry of history) {
    if (entry.bpm > bestBpm) bestBpm = entry.bpm;
  }

  return {
    latestBpm: history[history.length - 1]!.bpm,
    bestBpm,
    logCount: history.length,
    history,
  };
}

/** Evaluates how close the player is to graduating all 3 active techniques in a stage. */
export function getStageProgress(
  stage: MasteryStage,
  exerciseMap: ReadonlyMap<string, ExerciseTemplate>,
  logs: readonly BpmLogEntry[],
): StageProgressSummary {
  const techniques: StageTechniqueProgress[] = stage.techniqueIds
    .map((id) => exerciseMap.get(id))
    .filter((ex): ex is ExerciseTemplate => Boolean(ex))
    .map((exercise) => {
      const stats = getExerciseStats(exercise.id, logs);
      const bestBpm = stats.bestBpm ?? 0;
      const targetBpm = exercise.graduationBpm ?? exercise.defaultBpm;
      const percent = targetBpm > 0 ? Math.min(100, Math.round((bestBpm / targetBpm) * 100)) : 0;
      return {
        exercise,
        bestBpm,
        targetBpm,
        percent,
        isGraduated: bestBpm >= targetBpm,
      };
    });

  const completedCount = techniques.filter((t) => t.isGraduated).length;
  return {
    stage,
    techniques,
    completedCount,
    isReadyToGraduate: techniques.length > 0 && completedCount === techniques.length,
  };
}

/** Computes the current consecutive-day practice streak ending today or yesterday (in local time). */
export function getPracticeStreak(sessions: readonly SessionRecord[], today = new Date()): number {
  if (sessions.length === 0) return 0;

  const isoOf = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const practicedDays = new Set(
    sessions.map((s) => {
      // Preserve bare YYYY-MM-DD test fixtures; convert full UTC timestamps to local calendar dates
      if (/^\d{4}-\d{2}-\d{2}$/.test(s.dateIso)) return s.dateIso;
      const parsed = new Date(s.dateIso);
      return Number.isNaN(parsed.getTime()) ? s.dateIso.slice(0, 10) : isoOf(parsed);
    }),
  );

  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  if (!practicedDays.has(isoOf(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!practicedDays.has(isoOf(cursor))) return 0;
  }

  let streak = 0;
  while (practicedDays.has(isoOf(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/** Computes total practiced minutes in the last 7 rolling days. */
export function getWeeklyMinutes(sessions: readonly SessionRecord[], now = new Date()): number {
  const cutoffMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  let totalSec = 0;
  for (const session of sessions) {
    const ts = Date.parse(session.dateIso);
    if (!Number.isNaN(ts) && ts >= cutoffMs) {
      totalSec += session.durationSec;
    }
  }
  return Math.round(totalSec / 60);
}

/** Converts an `ExerciseTemplate` into a configurable `WorkoutBlock`. */
export function templateToBlock(
  template: ExerciseTemplate,
  length: RoutineLength,
  override?: { durationMin?: number; defaultBpm?: number; subdivision?: WorkoutBlock['subdivision'] },
): WorkoutBlock {
  const baseDuration = length === 'quick' ? template.quickDurationMin : template.defaultDurationMin;
  return {
    id: `blk-${template.id}`,
    exerciseId: template.id,
    title: template.title,
    subtitle: template.subtitle,
    category: template.category,
    mode: template.mode,
    durationMin: override?.durationMin ?? baseDuration,
    defaultBpm: override?.defaultBpm ?? template.defaultBpm,
    subdivision: override?.subdivision ?? template.subdivision,
    beatsPerBar: template.beatsPerBar,
    graduationBpm: template.graduationBpm,
    caged: template.caged ? { ...template.caged, shapes: [...template.caged.shapes] } : undefined,
    cues: [...template.cues],
    tab: template.tab,
    links: template.links ? [...template.links] : undefined,
  };
}

/** Builds a song practice `WorkoutBlock` for either its Rhythm or Solo section. */
export function songToBlock(
  song: SongItem,
  part: 'rhythm' | 'solo',
  progress?: { rhythmTab?: string; soloTab?: string; notes?: string },
  durationMin = 12,
): WorkoutBlock {
  const section = part === 'rhythm' ? song.rhythm : song.solo;
  const personalTab = part === 'rhythm' ? progress?.rhythmTab : progress?.soloTab;
  return {
    id: `blk-song-${song.id}-${part}`,
    exerciseId: `song-${song.id}-${part}`,
    title: `${song.title} — ${part === 'rhythm' ? 'Rhythm' : 'Solo'}`,
    subtitle: `${song.artist} · Target ${section.targetBpm} BPM`,
    category: part === 'rhythm' ? 'song-rhythm' : 'song-solo',
    mode: 'timer',
    durationMin,
    defaultBpm: Math.round(section.targetBpm * 0.75),
    subdivision: section.subdivision,
    beatsPerBar: 4,
    graduationBpm: section.targetBpm,
    cues: [section.focus, ...section.cues],
    tab: personalTab,
    notes: progress?.notes,
    links: [
      { label: 'Ultimate Guitar', url: song.ugSearchUrl },
      { label: 'Songsterr', url: song.songsterrSearchUrl },
    ],
    songId: song.id,
    songPart: part,
  };
}

/** Synthesizes the user's active daily focused workout for the current stage and song. */
export function buildDailyStageWorkout(
  stage: MasteryStage,
  data: PracticeData,
  exerciseMap: ReadonlyMap<string, ExerciseTemplate>,
  activeSong: SongItem | undefined,
): Workout {
  const length = data.routineLength;
  const blocks: WorkoutBlock[] = [];

  const warmup = exerciseMap.get(stage.warmupExerciseId);
  if (warmup) {
    blocks.push(templateToBlock(warmup, length, data.stageOverrides[warmup.id]));
  }

  for (const techId of stage.techniqueIds) {
    const tech = exerciseMap.get(techId);
    if (tech) {
      blocks.push(templateToBlock(tech, length, data.stageOverrides[tech.id]));
    }
  }

  if (activeSong) {
    const songState = data.songProgress[activeSong.id];
    const songMinutes = length === 'quick' ? 10 : 15;
    blocks.push(songToBlock(activeSong, data.activeSongPart, songState, songMinutes));
  }

  return {
    id: `stage-daily-${stage.id}`,
    name: `Stage ${stage.stageNumber}: ${stage.title}`,
    description: `${stage.tagline} · ${length === 'quick' ? 'Quick Session' : 'Full Focused Session'}`,
    isBuiltIn: true,
    blocks,
    updatedAt: new Date().toISOString(),
  };
}

/** Returns total configured duration in minutes for a workout. */
export function getWorkoutTotalMinutes(workout: Workout): number {
  return workout.blocks.reduce((sum, b) => sum + Math.max(1, b.durationMin), 0);
}
