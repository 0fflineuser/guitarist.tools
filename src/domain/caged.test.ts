import { describe, expect, it } from 'vitest';
import {
  createCagedNoteGetter,
  getRemainingShapeNoteLabels,
  getShapePrimaryMidiNotes,
  matchPlayedMidiToShape,
} from './caged';
import { getShapeFretWindow, NUM_FRETS } from './music';
import { DEFAULT_GUITAR_TUNING_CONFIG } from './tuning';

describe('caged single-shape window & D-shape completion', () => {
  it('renders only a single primary fret window when onlyPrimaryOctave is enabled', () => {
    const keyIndex = 4; // E
    const scaleType = 'minor' as const;
    const [low, high] = getShapeFretWindow('D', keyIndex, scaleType);
    expect([low, high]).toEqual([4, 8]);

    const getNote = createCagedNoteGetter({
      keyIndex,
      scaleType,
      shape: 'D',
      onlyPrimaryOctave: true,
      labelMode: 'notes',
      showPentatonic: true,
      showChord: false,
      showBluesNote: false,
      tuning: DEFAULT_GUITAR_TUNING_CONFIG,
    });

    for (let s = 0; s < 6; s++) {
      const rootMidi = DEFAULT_GUITAR_TUNING_CONFIG.midiNotes[s]!;
      for (let f = 0; f <= NUM_FRETS; f++) {
        const note = getNote(s, f, rootMidi + f);
        if (f < low || f > high) {
          expect(note).toBeNull();
        }
      }
    }
  });

  it('tracks every target note of the D shape and reports remaining labels accurately', () => {
    const targets = getShapePrimaryMidiNotes('D', 4, 'minor', DEFAULT_GUITAR_TUNING_CONFIG);
    expect(targets.size).toBeGreaterThan(10);

    const played = new Set<number>();
    const allNotes = [...targets];
    for (const midi of allNotes.slice(0, -2)) {
      const matched = matchPlayedMidiToShape(midi, targets);
      expect(matched).toBe(midi);
      played.add(matched!);
    }

    const remaining = getRemainingShapeNoteLabels(targets, played);
    expect(remaining).toHaveLength(2);

    for (const midi of allNotes.slice(-2)) {
      played.add(matchPlayedMidiToShape(midi, targets)!);
    }
    expect(getRemainingShapeNoteLabels(targets, played)).toEqual([]);
  });
});
