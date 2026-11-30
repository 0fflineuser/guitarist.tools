import { describe, expect, it } from 'vitest';
import {
  getBlueNoteIndex,
  getChordTones,
  getIntervalName,
  getPentatonicNotes,
  getScaleNotes,
  getShapeFretWindow,
  isInShapeWindow,
} from './music';
import { createCagedNoteGetter, getShapePrimaryMidiNotes, matchPlayedMidiToShape } from './caged';

describe('music theory and CAGED geometry', () => {
  it('should compute E minor scale and E minor pentatonic accurately', () => {
    // E = 4 -> E, F#, G, A, B, C, D => [4, 6, 7, 9, 11, 0, 2]
    expect(getScaleNotes(4, 'minor')).toEqual([4, 6, 7, 9, 11, 0, 2]);
    // E Minor Pentatonic -> E, G, A, B, D => [4, 7, 9, 11, 2]
    expect(getPentatonicNotes(4, 'minor')).toEqual([4, 7, 9, 11, 2]);
    // b5 of E is Bb (10)
    expect(getBlueNoteIndex(4)).toBe(10);
    // E minor triad -> E, G, B => [4, 7, 11]
    expect(getChordTones(4, 'minor')).toEqual([4, 7, 11]);
  });

  it('should map interval names relative to root', () => {
    expect(getIntervalName(4, 4)).toBe('1');
    expect(getIntervalName(7, 4)).toBe('b3');
    expect(getIntervalName(10, 4)).toBe('b5');
    expect(getIntervalName(11, 4)).toBe('5');
  });

  it('should respect the C-shape G-string boundary exception', () => {
    // C Major C shape starts at fret 0 -> window [0, 4], G string (index 2) fret 4 is excluded
    expect(getShapeFretWindow('C', 0, 'major')).toEqual([0, 4]);
    expect(isInShapeWindow(2, 4, 'C', 0, 'major')).toBe(false);
    expect(isInShapeWindow(2, 2, 'C', 0, 'major')).toBe(true);
  });

  it('should render root, scale, and blue note metadata via createCagedNoteGetter', () => {
    const getNote = createCagedNoteGetter({
      keyIndex: 4, // E
      scaleType: 'minor-pentatonic',
      shape: 'G',
      labelMode: 'intervals',
      showPentatonic: true,
      showChord: true,
      showBluesNote: true,
    });

    // Low E string (index 5) fret 12 is E (in E minor G shape window [11, 15])
    const rootNote = getNote(5, 12, 52);
    expect(rootNote?.variant).toBe('root');
    expect(rootNote?.label).toBe('1');
    expect(rootNote?.isChordTone).toBe(true);
  });

  it('should match played notes in both primary and open-position octave windows of a CAGED shape', () => {
    const primary = getShapePrimaryMidiNotes('G', 4, 'minor'); // E minor G shape (frets 11-15)
    expect(matchPlayedMidiToShape(52, primary)).toBe(52); // E3 on fret 12
    expect(matchPlayedMidiToShape(40, primary)).toBe(52); // Open low E2 maps cleanly to canonical E3
    expect(matchPlayedMidiToShape(41, primary)).toBeNull(); // F2 is outside E natural minor
  });
});
