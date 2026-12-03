import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXERCISE_TAB,
  INTERACTIVE_EXERCISES,
  parseExerciseTabParam,
  parseRhythmPatternParam,
} from './exercisesCatalog';

describe('exercisesCatalog', () => {
  it('should expose all seven standalone interactive exercises with unique ids', () => {
    const ids = INTERACTIVE_EXERCISES.map((ex) => ex.id);

    expect(ids).toEqual([
      'gallop-sync',
      'call-response',
      'open-chords',
      'bending',
      'legato',
      'caged-shapes',
      'scale-heatmap',
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('should parse valid exercise tab query params and legacy aliases', () => {
    expect(parseExerciseTabParam('gallop-sync')).toBe('gallop-sync');
    expect(parseExerciseTabParam('call-response')).toBe('call-response');
    expect(parseExerciseTabParam('call-and-response')).toBe('call-response');
    expect(parseExerciseTabParam('open-chords')).toBe('open-chords');
    expect(parseExerciseTabParam('chords')).toBe('open-chords');
    expect(parseExerciseTabParam('bending')).toBe('bending');
    expect(parseExerciseTabParam('legato')).toBe('legato');
    expect(parseExerciseTabParam('caged-shapes')).toBe('caged-shapes');
    expect(parseExerciseTabParam('scale-heatmap')).toBe('scale-heatmap');
    expect(parseExerciseTabParam('caged-scales')).toBe('caged-shapes');
    expect(parseExerciseTabParam('heatmap')).toBe('scale-heatmap');
  });

  it('should fall back to the default exercise tab when param is missing or unknown', () => {
    expect(parseExerciseTabParam(null)).toBe(DEFAULT_EXERCISE_TAB);
    expect(parseExerciseTabParam('')).toBe(DEFAULT_EXERCISE_TAB);
    expect(parseExerciseTabParam('unknown-drill')).toBe(DEFAULT_EXERCISE_TAB);
  });

  it('should parse valid rhythm pattern query params and fall back to gallop', () => {
    expect(parseRhythmPatternParam('reverse-gallop')).toBe('reverse-gallop');
    expect(parseRhythmPatternParam('downpicking')).toBe('downpicking');
    expect(parseRhythmPatternParam('sixteenths')).toBe('sixteenths');
    expect(parseRhythmPatternParam(null)).toBe('gallop');
    expect(parseRhythmPatternParam('invalid')).toBe('gallop');
  });
});
