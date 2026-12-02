import { describe, expect, it } from 'vitest';
import {
  computeElapsedSeconds,
  formatElapsedClock,
  formatEtaDuration,
  formatStageCounter,
  formatTimeSince,
} from './jobProgressMath';

describe('jobProgressMath', () => {
  it('should format elapsed clocks for sub-hour and multi-hour durations', () => {
    expect(formatElapsedClock(0)).toBe('00:00');
    expect(formatElapsedClock(125)).toBe('02:05');
    expect(formatElapsedClock(3723)).toBe('1:02:03');
  });

  it('should format ETA durations concisely and ignore invalid inputs', () => {
    expect(formatEtaDuration(null)).toBeNull();
    expect(formatEtaDuration(-5)).toBeNull();
    expect(formatEtaDuration(38)).toBe('~38s left');
    expect(formatEtaDuration(145)).toBe('~2m 25s left');
    expect(formatEtaDuration(5340)).toBe('~1h 29m left');
  });

  it('should compute non-negative elapsed seconds and human relative time', () => {
    const start = '2026-12-01T16:00:00.000Z';
    const nowMs = Date.parse('2026-12-01T16:01:25.000Z');
    expect(computeElapsedSeconds(start, nowMs)).toBe(85);
    expect(formatTimeSince(start, nowMs)).toBe('1m 25s ago');
    expect(formatTimeSince('2026-12-01T16:01:24.000Z', nowMs)).toBe('just now');
  });

  it('should format item counters when valid total is present', () => {
    expect(formatStageCounter(13, 67, 'chunks')).toBe('13 / 67 chunks');
    expect(formatStageCounter(4, 8, 'stems')).toBe('4 / 8 stems');
    expect(formatStageCounter(null, 67, 'chunks')).toBeNull();
  });
});
