import type { PracticeData, Workout } from './types';

/**
 * Resolves the user's active Today workout from their saved routines.
 * Returns `null` when no routine has been selected for Today so the UI shows the welcome screen.
 */
export function resolveActiveTodayWorkout(data: PracticeData): Workout | null {
  if (!data.activeTodayWorkoutId) return null;
  return data.customWorkouts.find((w) => w.id === data.activeTodayWorkoutId) ?? null;
}
