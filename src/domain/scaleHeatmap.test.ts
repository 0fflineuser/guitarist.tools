import { describe, expect, it } from 'vitest';
import {
  ScaleHeatmapSession,
  computeHeatLevel,
  createScaleHeatmapNoteGetter,
} from './scaleHeatmap';
import { DEFAULT_GUITAR_TUNING_CONFIG } from './tuning';

function midiToHz(continuousMidi: number): number {
  return 440 * Math.pow(2, (continuousMidi - 69) / 12);
}

function feedSteadyNote(
  session: ScaleHeatmapSession,
  midiNote: number,
  startMs: number,
  durationMs: number,
  stepMs = 15,
): number {
  let hits = 0;
  for (let t = startMs; t <= startMs + durationMs; t += stepMs) {
    if (session.recordPitchSample(midiNote, t, midiToHz(midiNote))) hits++;
  }
  return hits;
}

describe('ScaleHeatmapSession', () => {
  it('debounces sustained pitch frames into a single hit and re-triggers on onset or silence', () => {
    const session = new ScaleHeatmapSession();

    // Sustain E2 (MIDI 40) across 100ms -> counts once after >=35ms settled dwell
    expect(feedSteadyNote(session, 40, 100, 100, 15)).toBe(1);

    // Pick onset re-articulates E2 after >=95ms -> counts a second hit
    session.recordOnset(240);
    expect(session.recordPitchSample(40, 250, midiToHz(40))).toBe(true);

    // Legato hammer-on to G2 (MIDI 43, +3 semitones) held 90ms -> counts once
    expect(feedSteadyNote(session, 43, 300, 90, 15)).toBe(1);

    // Silence gap (>=150ms) then G2 again -> counts again
    expect(feedSteadyNote(session, 43, 600, 60, 15)).toBe(1);

    const snap = session.getSnapshot(4, 'minor');
    expect(snap.totalPlayed).toBe(4);
    expect(snap.inScaleCount).toBe(4);
    expect(snap.outsideScaleCount).toBe(0);
    expect(snap.inScaleAccuracyPct).toBe(100);
    expect(snap.countsByMidi[40]).toBe(2);
    expect(snap.countsByMidi[43]).toBe(2);
  });

  it('ignores passing chromatic notes slid over on a fretted guitar without counting them out-of-scale', () => {
    const session = new ScaleHeatmapSession();

    // Pick A3 (MIDI 57, in E minor) and sustain cleanly
    session.recordOnset(100);
    expect(feedSteadyNote(session, 57, 105, 100, 10)).toBe(1);

    // Slide up from A3 (57) across A#3 (58, outside E minor, 50ms) and B3 (59, 60ms) to C4 (60, 200ms)
    expect(feedSteadyNote(session, 58, 215, 50, 10)).toBe(0);
    expect(feedSteadyNote(session, 59, 275, 60, 10)).toBe(0);
    expect(feedSteadyNote(session, 60, 345, 200, 10)).toBe(1);

    // Slide back down across B3 (59, 45ms) and A#3 (58, 45ms) to A3 (57, 180ms)
    expect(feedSteadyNote(session, 59, 555, 45, 10)).toBe(0);
    expect(feedSteadyNote(session, 58, 610, 45, 10)).toBe(0);
    expect(feedSteadyNote(session, 57, 665, 180, 10)).toBe(1);

    const snap = session.getSnapshot(4, 'minor');
    expect(snap.countsByMidi[57]).toBe(2);
    expect(snap.countsByMidi[60]).toBe(1);
    expect(snap.countsByMidi[58]).toBeUndefined();
    expect(snap.countsByMidi[59]).toBeUndefined();
    expect(snap.outsideScaleCount).toBe(0);
    expect(snap.inScaleAccuracyPct).toBe(100);
  });

  it('ignores intermediate semitones during a slow continuous string bend', () => {
    const session = new ScaleHeatmapSession();

    // Pick D4 (MIDI 62, in E minor)
    session.recordOnset(100);
    expect(feedSteadyNote(session, 62, 105, 100, 10)).toBe(1);

    // Slow whole-step bend D4 (62) -> E4 (64), gliding through D#4 (63) over 140ms
    let bendMidHits = 0;
    for (let i = 0; i <= 14; i++) {
      const t = 215 + i * 10;
      const continuousMidi = 62.55 + (i / 14) * 0.9; // 62.55 -> 63.45 (all round to 63 = D#4)
      if (session.recordPitchSample(63, t, midiToHz(continuousMidi))) bendMidHits++;
    }
    expect(bendMidHits).toBe(0);

    // Settle on bend target E4 (64) with light ±15c vibrato for 200ms
    let targetHits = 0;
    for (let i = 0; i <= 20; i++) {
      const t = 365 + i * 10;
      const vibratoSemitones = 0.15 * Math.sin((i / 20) * Math.PI * 2);
      if (session.recordPitchSample(64, t, midiToHz(64 + vibratoSemitones))) targetHits++;
    }
    expect(targetHits).toBe(1);

    const snap = session.getSnapshot(4, 'minor');
    expect(snap.countsByMidi[62]).toBe(1);
    expect(snap.countsByMidi[63]).toBeUndefined();
    expect(snap.countsByMidi[64]).toBe(1);
    expect(snap.outsideScaleCount).toBe(0);
  });

  it('distinguishes intentionally played in-scale vs outside-scale hits and populates hover tooltip details', () => {
    const session = new ScaleHeatmapSession();

    // Play E4 (MIDI 64, in E minor) 3 times and C#4 (MIDI 61, outside E minor) 1 time
    for (let i = 0; i < 3; i++) {
      const base = i * 400;
      session.recordOnset(base);
      feedSteadyNote(session, 64, base + 5, 60, 15);
    }
    session.recordOnset(1400);
    feedSteadyNote(session, 61, 1405, 60, 15);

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
