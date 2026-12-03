import { describe, expect, it } from 'vitest';
import {
  CALL_RESPONSE_PATTERNS,
  formatSixteenthSyllable,
  gradeCallResponseAttempt,
  listCallResponsePatterns,
  pickNextCallResponsePattern,
} from './callResponseRhythm';

describe('callResponseRhythm domain', () => {
  it('provides curated patterns across all difficulty tiers and bar lengths', () => {
    for (const difficulty of ['beginner', 'intermediate', 'advanced'] as const) {
      for (const bars of [1, 2] as const) {
        const list = listCallResponsePatterns(difficulty, bars);
        expect(list.length).toBeGreaterThanOrEqual(2);
        for (const p of list) {
          expect(p.slots.length).toBeGreaterThanOrEqual(4);
          expect(Math.max(...p.slots)).toBeLessThan(bars * 16);
        }
      }
    }
    expect(CALL_RESPONSE_PATTERNS.length).toBeGreaterThanOrEqual(16);
  });

  it('avoids immediate repeats when picking the next pattern', () => {
    const first = pickNextCallResponsePattern('intermediate', 1, undefined, () => 0);
    const second = pickNextCallResponsePattern('intermediate', 1, first.id, () => 0);
    expect(second.id).not.toBe(first.id);
  });

  it('grades perfect on-grid responses at 100% accuracy and passed', () => {
    const pattern = listCallResponsePatterns('intermediate', 1)[0]!;
    const bpm = 120;
    const sixteenthMs = (60_000 / bpm) / 4; // 125 ms
    const startMs = 10_000;
    const onsets = pattern.slots.map((s) => startMs + s * sixteenthMs + 6);

    const res = gradeCallResponseAttempt({
      pattern,
      responseStartPerfMs: startMs,
      bpm,
      detectedOnsetsMs: onsets,
    });

    expect(res.perfectCount).toBe(pattern.slots.length);
    expect(res.missCount).toBe(0);
    expect(res.extraHits).toBe(0);
    expect(res.accuracyPct).toBe(100);
    expect(res.avgOffsetMs).toBeCloseTo(6, 1);
    expect(res.passed).toBe(true);
  });

  it('penalizes missed hits and stray extra hits accurately', () => {
    const pattern = listCallResponsePatterns('beginner', 1)[0]!; // 4 quarter notes: [0, 4, 8, 12]
    const bpm = 100;
    const sixteenthMs = (60_000 / bpm) / 4; // 150 ms
    const startMs = 5_000;

    // Play only 2 of 4 hits + 2 stray off-beat hits
    const onsets = [
      startMs + 0 * sixteenthMs,
      startMs + 2 * sixteenthMs, // stray
      startMs + 4 * sixteenthMs + 45, // good (+45ms)
      startMs + 10 * sixteenthMs, // stray
    ];

    const res = gradeCallResponseAttempt({
      pattern,
      responseStartPerfMs: startMs,
      bpm,
      detectedOnsetsMs: onsets,
    });

    expect(res.perfectCount).toBe(1);
    expect(res.goodCount).toBe(1);
    expect(res.missCount).toBe(2);
    expect(res.extraHits).toBe(2);
    expect(res.passed).toBe(false);
    expect(res.accuracyPct).toBeLessThan(60);
  });

  it('formats 16th-note syllables accurately', () => {
    expect(formatSixteenthSyllable(0)).toBe('1');
    expect(formatSixteenthSyllable(1)).toBe('e');
    expect(formatSixteenthSyllable(2)).toBe('&');
    expect(formatSixteenthSyllable(3)).toBe('a');
    expect(formatSixteenthSyllable(12)).toBe('4');
  });
});
