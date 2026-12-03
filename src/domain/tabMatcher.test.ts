import { describe, expect, it } from 'vitest';
import {
  collectExpiredMisses,
  matchOnsetToPalmMuteTarget,
  matchPitchToTargets,
  TabMatchSession,
  type ScheduledTabTarget,
} from './tabMatcher';

function makeTargets(iteration = 0, offsetMs = 0): ScheduledTabTarget[] {
  // Seek And Destroy Intro bar @ 140 BPM: 0(pm) - 0(pm) - 7(h) - 8(p) - 7
  return [
    {
      colId: 'b0-s0',
      iteration,
      expectedAtMs: 1000 + offsetMs,
      notes: [{ stringIndex: 4, fret: 0, midiNote: 45, technique: 'pm' }],
      hasPalmMute: true,
      status: 'pending',
    },
    {
      colId: 'b0-s2',
      iteration,
      expectedAtMs: 1214 + offsetMs,
      notes: [{ stringIndex: 4, fret: 0, midiNote: 45, technique: 'pm' }],
      hasPalmMute: true,
      status: 'pending',
    },
    {
      colId: 'b0-s4',
      iteration,
      expectedAtMs: 1428 + offsetMs,
      notes: [{ stringIndex: 2, fret: 7, midiNote: 62, technique: 'h' }],
      hasPalmMute: false,
      status: 'pending',
    },
    {
      colId: 'b0-s5',
      iteration,
      expectedAtMs: 1535 + offsetMs,
      notes: [{ stringIndex: 2, fret: 8, midiNote: 63, technique: 'p' }],
      hasPalmMute: false,
      status: 'pending',
    },
    {
      colId: 'b0-s6',
      iteration,
      expectedAtMs: 1642 + offsetMs,
      notes: [{ stringIndex: 2, fret: 7, midiNote: 62 }],
      hasPalmMute: false,
      status: 'pending',
    },
  ];
}

describe('tabMatcher (low-latency windowed pitch & AM4 onset matching)', () => {
  it('matches rapid 140 BPM Seek And Destroy palm-mutes + 16th hammer-on/pull-off notes with realistic latency', () => {
    const targets = makeTargets(0);

    // First palm-muted open A caught via AM4 pick onset
    expect(matchOnsetToPalmMuteTarget(targets, 1012, null)).toEqual({ colId: 'b0-s0', iteration: 0 });
    // Second palm-muted open A played 25ms early
    expect(matchPitchToTargets(targets, 45, 1189)).toEqual({ colId: 'b0-s2', iteration: 0 });
    // Rapid 7-8-7 (D4 -> Eb4 -> D4) with slight YIN settle latency (+40ms)
    expect(matchPitchToTargets(targets, 62, 1468)).toEqual({ colId: 'b0-s4', iteration: 0 });
    expect(matchPitchToTargets(targets, 63, 1580)).toEqual({ colId: 'b0-s5', iteration: 0 });
    expect(matchPitchToTargets(targets, 62, 1690)).toEqual({ colId: 'b0-s6', iteration: 0 });

    expect(collectExpiredMisses(targets, 2500)).toEqual([]);
  });

  it('does not prematurely mark notes missed until grace window passes', () => {
    const targets = makeTargets(0);
    expect(collectExpiredMisses(targets, 1150)).toEqual([]);
    expect(collectExpiredMisses(targets, 1250)).toEqual([{ colId: 'b0-s0', iteration: 0 }]);
  });

  it('rejects octave-wrong monophonic pitches and verifies power chords via harmonic-comb spectral frames', () => {
    const session = new TabMatchSession();
    const e5Chord = [
      { stringIndex: 5, fret: 0, midiNote: 40 },
      { stringIndex: 4, fret: 2, midiNote: 47 },
    ];
    session.scheduleTarget('b0-s0', 1000, [{ stringIndex: 5, fret: 0, midiNote: 40 }], 0);
    session.scheduleTarget('b0-s4', 1500, e5Chord, 0);
    session.advanceCursor(0, 1000);

    // Playing E3 (52) or E4 (64) must NOT match low E2 (40)
    expect(session.recordPitch(52, 1010).changed).toBe(false);
    expect(session.recordPitch(64, 1015).changed).toBe(false);
    expect(session.recordPitch(40, 1020).changed).toBe(true);

    // Power chord E5 (82.41 Hz + 123.47 Hz) verified via spectral harmonic-comb
    const sr = 48_000;
    const e5Audio = new Float32Array(4096);
    for (let i = 0; i < e5Audio.length; i++) {
      const t = i / sr;
      e5Audio[i] =
        0.12 * (Math.sin(2 * Math.PI * 82.41 * t) + 0.4 * Math.sin(2 * Math.PI * 164.82 * t)) +
        0.12 * (Math.sin(2 * Math.PI * 123.47 * t) + 0.4 * Math.sin(2 * Math.PI * 246.94 * t));
    }
    const res = session.recordSpectralFrame(e5Audio, sr, 1510);
    expect(res.visibleMap['b0-s4']).toBe('hit');
  });
});

describe('TabMatchSession (independent per-loop-iteration tracking)', () => {
  it('tracks every loop iteration independently without stacking previous hits', () => {
    const session = new TabMatchSession();
    const noteA = [{ stringIndex: 4, fret: 0, midiNote: 45, technique: 'pm' as const }];
    const noteD = [{ stringIndex: 2, fret: 7, midiNote: 62 }];

    // Pass 1 (iteration 0): hit both notes
    session.scheduleTarget('b0-s0', 1000, noteA, 0);
    session.scheduleTarget('b0-s4', 1400, noteD, 0);
    expect(session.advanceCursor(0, 1000)).toEqual({ changed: true, visibleMap: {}, passNumber: 1 });
    expect(session.recordPitch(45, 1010)).toEqual({
      changed: true,
      visibleMap: { 'b0-s0': 'hit' },
      passNumber: 1,
    });
    expect(session.recordPitch(62, 1410)).toEqual({
      changed: true,
      visibleMap: { 'b0-s0': 'hit', 'b0-s4': 'hit' },
      passNumber: 1,
    });

    // Pass 2 (iteration 1): lookahead schedules same column IDs; cursor wraps -> previous hits cleared!
    session.scheduleTarget('b0-s0', 1800, noteA, 1);
    session.scheduleTarget('b0-s4', 2200, noteD, 1);
    const wrapRes = session.advanceCursor(1, 1800);
    expect(wrapRes).toEqual({ changed: true, visibleMap: {}, passNumber: 2 });

    // On Pass 2, user misses b0-s0 (even though they hit it on Pass 1) and hits b0-s4
    const missRes = session.advanceCursor(1, 2060);
    expect(missRes).toEqual({
      changed: true,
      visibleMap: { 'b0-s0': 'miss' },
      passNumber: 2,
    });
    expect(session.recordPitch(62, 2215)).toEqual({
      changed: true,
      visibleMap: { 'b0-s0': 'miss', 'b0-s4': 'hit' },
      passNumber: 2,
    });
  });

  it('preserves early hits on the upcoming pass and prevents stale pass misses from bleeding over', () => {
    const session = new TabMatchSession();
    const noteA = [{ stringIndex: 4, fret: 0, midiNote: 45 }];
    const noteE = [{ stringIndex: 5, fret: 0, midiNote: 40 }];

    // Pass 1 (iteration 0): user hits first note, skips last note (b0-s6 @ 1600ms)
    session.scheduleTarget('b0-s0', 1000, noteA, 0);
    session.scheduleTarget('b0-s6', 1600, noteE, 0);
    session.advanceCursor(0, 1000);
    session.recordPitch(45, 1005);

    // Lookahead schedules Pass 2's first note (b0-s0 @ 1750ms) before cursor wraps
    session.scheduleTarget('b0-s0', 1750, noteA, 1);

    // User plays Pass 2's downbeat 40ms early (at 1710ms) while cursor is still on Pass 1
    const earlyHit = session.recordPitch(45, 1710);
    expect(earlyHit.changed).toBe(false); // Pass 1 display unchanged

    // Cursor wraps to Pass 2 -> Pass 1 clears, Pass 2 immediately shows the early hit!
    const pass2Start = session.advanceCursor(1, 1750);
    expect(pass2Start).toEqual({
      changed: true,
      visibleMap: { 'b0-s0': 'hit' },
      passNumber: 2,
    });

    // At 1900ms, Pass 1's skipped b0-s6 (1600 + 230 = 1830ms) expires — MUST NOT bleed into Pass 2!
    const afterExpiry = session.advanceCursor(1, 1900);
    expect(afterExpiry).toEqual({
      changed: false,
      visibleMap: { 'b0-s0': 'hit' },
      passNumber: 2,
    });
  });
});
