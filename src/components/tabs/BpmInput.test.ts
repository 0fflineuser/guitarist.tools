import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_BPM, DEFAULT_MIN_BPM, parseCommittedBpm } from './bpmInputUtils';

describe('parseCommittedBpm', () => {
  it('preserves valid integer tempos including 160 and 180 without premature clamping', () => {
    expect(parseCommittedBpm('160', 120)).toBe(160);
    expect(parseCommittedBpm('180', 120)).toBe(180);
    expect(parseCommittedBpm('240', 120)).toBe(240);
  });

  it('falls back to the previous BPM when cleared empty or invalid', () => {
    expect(parseCommittedBpm('', 160)).toBe(160);
    expect(parseCommittedBpm('   ', 180)).toBe(180);
    expect(parseCommittedBpm('abc', 140)).toBe(140);
  });

  it('clamps out-of-range values only upon commit', () => {
    expect(parseCommittedBpm('10', 120)).toBe(DEFAULT_MIN_BPM);
    expect(parseCommittedBpm('999', 120)).toBe(DEFAULT_MAX_BPM);
  });
});
