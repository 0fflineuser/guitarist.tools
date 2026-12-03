import { describe, expect, it } from 'vitest';
import {
  buildLegatoSteps,
  doesLegatoMidiMatch,
  LEGATO_DRILLS,
  LegatoSessionTracker,
} from './legato';

describe('legato domain drills & AM4 pick-discipline tracker', () => {
  it('builds valid 3NPS and trill patterns with exact articulations', () => {
    expect(LEGATO_DRILLS.length).toBe(6);

    const climb = buildLegatoSteps('hammer-climb', 7);
    expect(climb).toHaveLength(9);
    expect(climb.filter((s) => s.articulation === 'pick')).toHaveLength(3);
    expect(climb.filter((s) => s.articulation === 'h')).toHaveLength(6);

    const fullScale = buildLegatoSteps('scale-3nps', 7);
    expect(fullScale).toHaveLength(18);
    expect(fullScale.filter((s) => s.articulation === 'pick')).toHaveLength(6);
  });

  it('tracks rapid hammer-pull rolls, calculates NPS, and audits legato purity via CoreAudio onsets', () => {
    const steps = buildLegatoSteps('hp-roll', 7, 2); // G: 7(pick) 9(h) 10(h) 9(p) 7(p) 9(h)
    const tracker = new LegatoSessionTracker(steps);

    // Play step 0 with a real pick onset
    tracker.recordPickOnset(1000, 0.12);
    expect(tracker.recordPitch(steps[0]!.midiNote, 1008).advanced).toBe(true);

    // Hammer-on & pull-off steps 1..4 smoothly with NO extra pick onset
    expect(tracker.recordPitch(steps[1]!.midiNote, 1108).advanced).toBe(true);
    expect(tracker.recordPitch(steps[2]!.midiNote, 1208).advanced).toBe(true);
    expect(tracker.recordPitch(steps[3]!.midiNote, 1308).advanced).toBe(true);
    expect(tracker.recordPitch(steps[4]!.midiNote, 1408).advanced).toBe(true);

    // Complete step 5 cleanly -> 1 rep done at ~10 NPS (150 BPM 16ths), 100% purity!
    const done = tracker.recordPitch(steps[5]!.midiNote, 1508);
    expect(done.advanced).toBe(true);
    expect(done.snapshot.justCompletedRep).toBe(true);
    expect(done.snapshot.repsCompleted).toBe(1);
    expect(done.snapshot.legatoPurityPct).toBe(100);
    expect(done.snapshot.notesPerSec).toBeCloseTo(10, 0);
    expect(done.snapshot.equivalent16thBpm).toBeGreaterThanOrEqual(145);

    // Now on rep 2, accidentally re-pick step 1 (a hammer-on) -> purity drops below 100%!
    tracker.recordPickOnset(1600, 0.12);
    tracker.recordPitch(steps[0]!.midiNote, 1608);
    tracker.recordPickOnset(1700, 0.14);
    const repicked = tracker.recordPitch(steps[1]!.midiNote, 1708);
    expect(repicked.snapshot.legatoPurityPct).toBeLessThan(100);
    expect(repicked.snapshot.repickedStepIndices).toContain(1);
  });

  it('accepts ±1 octave harmonic flips on hammer-ons without falsely matching adjacent frets', () => {
    const steps = buildLegatoSteps('hammer-climb', 5); // G5(60) -> G7(62 h) -> G8(63 h) ...
    const tracker = new LegatoSessionTracker(steps);

    expect(doesLegatoMidiMatch(62, 62)).toBe(true);
    expect(doesLegatoMidiMatch(74, 62)).toBe(true); // 2nd harmonic (+12)
    expect(doesLegatoMidiMatch(50, 62)).toBe(true); // sub-harmonic (-12)
    expect(doesLegatoMidiMatch(63, 62)).toBe(false); // adjacent fret must not match

    tracker.recordPickOnset(1000, 0.12);
    expect(tracker.recordPitch(steps[0]!.midiNote, 1005).advanced).toBe(true);
    // Hammer-on reports 2nd harmonic (+12 semitones) -> still advances cleanly!
    expect(tracker.recordPitch(steps[1]!.midiNote + 12, 1110).advanced).toBe(true);
    // Next hammer-on reports exact fundamental -> advances cleanly!
    expect(tracker.recordPitch(steps[2]!.midiNote, 1215).advanced).toBe(true);
    expect(tracker.getSnapshot().cursor).toBe(3);
  });
});
