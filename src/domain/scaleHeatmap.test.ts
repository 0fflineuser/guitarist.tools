import { describe, expect, it } from 'vitest';
import {
  ScaleHeatmapSession,
  computeHeatLevel,
  createScaleHeatmapNoteGetter,
} from './scaleHeatmap';
import { DEFAULT_GUITAR_TUNING_CONFIG } from './tuning';

describe('ScaleHeatmapSession', () => {
  it('debounces sustained pitch frames into a single hit and re-triggers on onset or silence', () => {
    const session = new ScaleHeatmapSession();

    // Sustain E2 (MIDI 40) across 5 consecutive frames -> counts once
    expect(session.recordPitchSample(40, 100)).toBe(false);
    expect(session.recordPitchSample(40, 115)).toBe(true);
    expect(session.recordPitchSample(40, 130)).toBe(false);
    expect(session.recordPitchSample(40, 145)).toBe(false);

    // Pick onset re-articulates E2 after >=95ms -> counts a second hit
    session.recordOnset(240);
    expect(session.recordPitchSample(40, 250)).toBe(true);

    // Transition to G2 (MIDI 43) -> requires 2 frames to confirm, then counts once
    expect(session.recordPitchSample(43, 300)).toBe(false);
    expect(session.recordPitchSample(43, 315)).toBe(true);

    // Silence gap (>=150ms) then G2 again -> counts again
    expect(session.recordPitchSample(43, 520)).toBe(false);
    expect(session.recordPitchSample(43, 535)).toBe(true);

    const snap = session.getSnapshot(4, 'minor');
    expect(snap.totalPlayed).toBe(4);
    expect(snap.inScaleCount).toBe(4);
    expect(snap.outsideScaleCount).toBe(0);
    expect(snap.inScaleAccuracyPct).toBe(100);
    expect(snap.countsByMidi[40]).toBe(2);
    expect(snap.countsByMidi[43]).toBe(2);
  });

  it('distinguishes in-scale vs outside-scale hits and populates hover tooltip details', () => {
    const session = new ScaleHeatmapSession();

    // Play E4 (MIDI 64, in E minor) 3 times and C#4 (MIDI 61, outside E minor) 1 time
    for (let i = 0; i < 3; i++) {
      const base = i * 400;
      session.recordPitchSample(64, base);
      session.recordPitchSample(64, base + 15);
    }
    session.recordPitchSample(61, 1400);
    session.recordPitchSample(61, 1415);

    const snap = session.getSnapshot(4, 'minor');
    expect(snap.totalPlayed).toBe(4);
    expect(snap.inScaleCount).toBe(3);
    expect(snap.outsideScaleCount).toBe(1);
    expect(snap.inScaleAccuracyPct).toBe(75);

    const getNote = createScaleHeatmapNoteGetter({
      keyIndex: 4,
      scaleType: 'minor',
      shape: 'ALL',
      labelMode: 'notes',
      showPentatonic: true,
      showChord: false,
      showBluesNote: false,
      tuning: DEFAULT_GUITAR_TUNING_CONFIG,
      snapshot: snap,
    });

    // High e string open (string 0, fret 0, MIDI 64 = E4)
    const eNote = getNote(0, 0, 64);
    expect(eNote?.heatTone).toBe('in-scale');
    expect(eNote?.heatLevel).toBe(5);
    expect(eNote?.playCount).toBe(3);
    expect(eNote?.tooltipDetail).toContain('Played 3 times (75%)');
    expect(eNote?.tooltipDetail).toContain('In scale');

    // G string fret 6 (string 2, fret 6, MIDI 61 = C#4, outside E minor)
    const outNote = getNote(2, 6, 61);
    expect(outNote?.heatTone).toBe('outside');
    expect(outNote?.heatLevel).toBe(2);
    expect(outNote?.playCount).toBe(1);
    expect(outNote?.tooltipDetail).toContain('Played 1 time (25%)');
    expect(outNote?.tooltipDetail).toContain('Outside scale');
  });

  it('computes 0–5 heat density levels cleanly', () => {
    expect(computeHeatLevel(0, 10)).toBe(0);
    expect(computeHeatLevel(1, 10)).toBe(1);
    expect(computeHeatLevel(4, 10)).toBe(2);
    expect(computeHeatLevel(6, 10)).toBe(3);
    expect(computeHeatLevel(8, 10)).toBe(4);
    expect(computeHeatLevel(10, 10)).toBe(5);
  });
});
