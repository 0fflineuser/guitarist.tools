import { describe, expect, it } from 'vitest';
import {
  BEND_INTERVALS,
  BendIntonationTracker,
  createBendPrompt,
  getAvailableBendNoteOptions,
  listBendCandidates,
  midiToFrequencyHz,
  resolveNextBendPrompt,
  type BendPrompt,
} from './bending';

describe('bending domain & intonation tracker', () => {
  it('supports quarter, half, full, 1½-step, and 2-step regular bends', () => {
    const ids = BEND_INTERVALS.map((b) => b.id);
    expect(ids).toEqual(['quarter', 'half', 'full', 'one-half', 'two-step']);
    expect(BEND_INTERVALS.map((b) => b.cents)).toEqual([50, 100, 200, 300, 400]);

    for (const spec of BEND_INTERVALS) {
      const prompt = createBendPrompt({
        mode: 'regular',
        intervalId: spec.id,
        stringFilter: 'all',
        random: () => 0.4,
      });
      expect(prompt.mode).toBe('regular');
      expect(prompt.targetCents).toBe(spec.cents);
      expect(prompt.bendFret).toBeGreaterThanOrEqual(spec.minFret);
      expect(prompt.bendFret).toBeLessThanOrEqual(spec.maxFret);
    }
  });

  it('generates exact Standard E guitar geometry for unison bends (e.g. e-12 + B-15, B-12 + G-14)', () => {
    // B-string bent up full step (+2) to e-string anchor => B fret is always e fret + 3
    const bToE = createBendPrompt({
      mode: 'unison',
      intervalId: 'full',
      stringFilter: 1,
      random: () => 0.5,
    });
    expect(bToE.anchorStringIndex).toBe(0);
    expect(bToE.bendStringIndex).toBe(1);
    expect(bToE.bendFret - (bToE.anchorFret ?? 0)).toBe(3);
    expect(bToE.targetMidiExact - bToE.baseMidi).toBe(2);

    // G-string bent up full step (+2) to B-string anchor => G fret is always B fret + 2
    const gToB = createBendPrompt({
      mode: 'unison',
      intervalId: 'full',
      stringFilter: 2,
      random: () => 0.5,
    });
    expect(gToB.anchorStringIndex).toBe(1);
    expect(gToB.bendStringIndex).toBe(2);
    expect(gToB.bendFret - (gToB.anchorFret ?? 0)).toBe(2);
    expect(gToB.targetMidiExact - gToB.baseMidi).toBe(2);
  });

  it('tracks regular quarter & full bends smoothly and requires holding in tune to lock', () => {
    const prompt: BendPrompt = {
      id: 'test-quarter',
      mode: 'regular',
      interval: BEND_INTERVALS[0]!, // +50¢ quarter bend
      bendStringIndex: 2,
      bendStringLabel: 'G',
      bendFret: 12,
      baseMidi: 67, // G4
      baseNoteName: 'G4',
      targetMidiExact: 67.5,
      targetNoteName: 'G4 +¼',
      targetCents: 50,
    };

    const tracker = new BendIntonationTracker(prompt, 15);

    // Start at unbent G4 (0¢)
    const start = tracker.update(midiToFrequencyHz(67), 1000);
    expect(start.zone).toBe('below');
    expect(start.sawBendRamp).toBe(true);
    expect(start.justLocked).toBe(false);

    // Bend into quarter-bend target (+52¢ => +2¢ error)
    const enter = tracker.update(midiToFrequencyHz(67.52), 1100);
    expect(enter.zone).toBe('in-tune');
    expect(enter.justLocked).toBe(false);

    // Hold steadily for 270ms => locks!
    const locked = tracker.update(midiToFrequencyHz(67.48), 1370);
    expect(locked.zone).toBe('locked');
    expect(locked.justLocked).toBe(true);
    expect(Math.abs(locked.lockedErrorCents ?? 99)).toBeLessThanOrEqual(5);
  });

  it('locks unison bend when both strings settle cleanly onto target pitch', () => {
    const prompt = createBendPrompt({
      mode: 'unison',
      intervalId: 'full',
      stringFilter: 1,
      random: () => 0.5,
    });
    const tracker = new BendIntonationTracker(prompt, 12);
    const targetHz = midiToFrequencyHz(prompt.targetMidiExact);

    // Unison mode allows locking directly when both strings converge to targetHz
    expect(tracker.update(targetHz * Math.pow(2, -4 / 1200), 2000).zone).toBe('in-tune');
    const done = tracker.update(targetHz * Math.pow(2, 2 / 1200), 2360);
    expect(done.zone).toBe('locked');
    expect(done.justLocked).toBe(true);
  });

  it('walks sequentially from startMidi to endMidi (ascending and descending) and wraps cleanly', () => {
    const asc = listBendCandidates({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: 2, // G string (MIDI 55), full bends frets 7..17 => MIDI 62..72
      startMidi: 64, // E4 (G-9)
      endMidi: 67, // G4 (G-12)
      deduplicateByPitch: true,
    });
    expect(asc.map((p) => p.baseMidi)).toEqual([64, 65, 66, 67]);
    expect(asc.map((p) => p.bendFret)).toEqual([9, 10, 11, 12]);

    const step0 = resolveNextBendPrompt({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: 2,
      orderMode: 'sequential',
      startMidi: 64,
      endMidi: 67,
      sequenceIndex: 0,
    });
    expect(step0.prompt.baseMidi).toBe(64);
    expect(step0.sequenceTotal).toBe(4);

    // Wraps index 4 back to 0 (startMidi)
    const wrapped = resolveNextBendPrompt({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: 2,
      orderMode: 'sequential',
      startMidi: 64,
      endMidi: 67,
      sequenceIndex: 4,
    });
    expect(wrapped.prompt.baseMidi).toBe(64);
    expect(wrapped.sequenceIndex).toBe(0);

    // Reversing startMidi > endMidi walks descending cleanly
    const desc = listBendCandidates({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: 2,
      startMidi: 67,
      endMidi: 64,
      deduplicateByPitch: true,
    });
    expect(desc.map((p) => p.baseMidi)).toEqual([67, 66, 65, 64]);
  });

  it('constrains random bend assignments strictly to the configured note interval', () => {
    const options = getAvailableBendNoteOptions({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: 'all',
    });
    expect(options.length).toBeGreaterThan(10);

    for (let i = 0; i < 15; i++) {
      const assigned = resolveNextBendPrompt({
        mode: 'regular',
        intervalId: 'full',
        stringFilter: 'all',
        orderMode: 'random',
        startMidi: 65,
        endMidi: 69,
        random: () => (i * 0.17) % 1,
      });
      expect(assigned.prompt.baseMidi).toBeGreaterThanOrEqual(65);
      expect(assigned.prompt.baseMidi).toBeLessThanOrEqual(69);
    }
  });
});
