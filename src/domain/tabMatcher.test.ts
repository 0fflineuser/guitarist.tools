import { describe, expect, it } from 'vitest';
import {
  collectExpiredMisses,
  matchOnsetToPalmMuteTarget,
  matchPitchToTargets,
  type ScheduledTabTarget,
} from './tabMatcher';

function makeTargets(): ScheduledTabTarget[] {
  // Seek And Destroy Intro bar @ 140 BPM: 0(pm) - 0(pm) - 7(h) - 8(p) - 7
  return [
    {
      colId: 'b0-s0',
      expectedAtMs: 1000,
      notes: [{ stringIndex: 4, fret: 0, midiNote: 45, technique: 'pm' }],
      hasPalmMute: true,
      status: 'pending',
    },
    {
      colId: 'b0-s2',
      expectedAtMs: 1214,
      notes: [{ stringIndex: 4, fret: 0, midiNote: 45, technique: 'pm' }],
      hasPalmMute: true,
      status: 'pending',
    },
    {
      colId: 'b0-s4',
      expectedAtMs: 1428,
      notes: [{ stringIndex: 2, fret: 7, midiNote: 62, technique: 'h' }],
      hasPalmMute: false,
      status: 'pending',
    },
    {
      colId: 'b0-s5',
      expectedAtMs: 1535,
      notes: [{ stringIndex: 2, fret: 8, midiNote: 63, technique: 'p' }],
      hasPalmMute: false,
      status: 'pending',
    },
    {
      colId: 'b0-s6',
      expectedAtMs: 1642,
      notes: [{ stringIndex: 2, fret: 7, midiNote: 62 }],
      hasPalmMute: false,
      status: 'pending',
    },
  ];
}

describe('tabMatcher (low-latency windowed pitch & AM4 onset matching)', () => {
  it('matches rapid 140 BPM Seek And Destroy palm-mutes + 16th hammer-on/pull-off notes with realistic latency', () => {
    const targets = makeTargets();

    // First palm-muted open A caught via AM4 pick onset
    expect(matchOnsetToPalmMuteTarget(targets, 1012, null)).toBe('b0-s0');
    // Second palm-muted open A played 25ms early
    expect(matchPitchToTargets(targets, 45, 1189)).toBe('b0-s2');
    // Rapid 7-8-7 (D4 -> Eb4 -> D4) with slight YIN settle latency (+40ms)
    expect(matchPitchToTargets(targets, 62, 1468)).toBe('b0-s4');
    expect(matchPitchToTargets(targets, 63, 1580)).toBe('b0-s5');
    expect(matchPitchToTargets(targets, 62, 1690)).toBe('b0-s6');

    expect(collectExpiredMisses(targets, 2500)).toEqual([]);
  });

  it('does not prematurely mark notes missed until grace window passes', () => {
    const targets = makeTargets();
    expect(collectExpiredMisses(targets, 1150)).toEqual([]);
    expect(collectExpiredMisses(targets, 1250)).toEqual(['b0-s0']);
  });
});
