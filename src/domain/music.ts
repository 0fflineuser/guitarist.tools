import type { CagedShape, ScaleType } from './types';

export const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export const SHAPES: readonly CagedShape[] = ['C', 'A', 'G', 'E', 'D'];

export const NUM_FRETS = 22;

export const INTERVAL_NAMES = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'] as const;

/** Open string pitch classes (Standard E: high e down to low E). */
export const STRING_ROOTS = [4, 11, 7, 2, 9, 4] as const;

/** Open string MIDI note numbers (Standard E: E4 down to E2). */
export const STRING_MIDI_ROOTS = [64, 59, 55, 50, 45, 40] as const;

/** Standard E string labels matching `STRING_MIDI_ROOTS` (index 0 = high e ... 5 = low E). */
export const STRING_LABELS = ['e', 'B', 'G', 'D', 'A', 'E'] as const;

export const STANDARD_STRINGS = [
  { note: 'E', midi: 40, name: '6th', label: 'E2' },
  { note: 'A', midi: 45, name: '5th', label: 'A2' },
  { note: 'D', midi: 50, name: '4th', label: 'D3' },
  { note: 'G', midi: 55, name: '3rd', label: 'G3' },
  { note: 'B', midi: 59, name: '2nd', label: 'B3' },
  { note: 'E', midi: 64, name: '1st', label: 'E4' },
] as const;

const SHAPE_BASES: Record<CagedShape, number> = {
  C: 0,
  A: 2,
  G: 4,
  E: 7,
  D: 9,
};

interface ScaleDefinition {
  label: string;
  intervals: readonly number[];
  isMinorFamily: boolean;
}

export const SCALE_DEFINITIONS: Record<ScaleType, ScaleDefinition> = {
  minor: { label: 'Natural Minor', intervals: [0, 2, 3, 5, 7, 8, 10], isMinorFamily: true },
  major: { label: 'Major (Ionian)', intervals: [0, 2, 4, 5, 7, 9, 11], isMinorFamily: false },
  'minor-pentatonic': { label: 'Minor Pentatonic', intervals: [0, 3, 5, 7, 10], isMinorFamily: true },
  'major-pentatonic': { label: 'Major Pentatonic', intervals: [0, 2, 4, 7, 9], isMinorFamily: false },
  blues: { label: 'Minor Blues', intervals: [0, 3, 5, 6, 7, 10], isMinorFamily: true },
  dorian: { label: 'Dorian', intervals: [0, 2, 3, 5, 7, 9, 10], isMinorFamily: true },
  'harmonic-minor': { label: 'Harmonic Minor', intervals: [0, 2, 3, 5, 7, 8, 11], isMinorFamily: true },
};

/** Returns pitch-class indices (0–11) belonging to the given key and scale. */
export function getScaleNotes(keyIndex: number, scaleType: ScaleType): number[] {
  const def = SCALE_DEFINITIONS[scaleType];
  return def.intervals.map((step) => (keyIndex + step) % 12);
}

/** Returns the 5 pentatonic pitch-class indices for the key's major or minor family. */
export function getPentatonicNotes(keyIndex: number, scaleType: ScaleType): number[] {
  const isMinor = SCALE_DEFINITIONS[scaleType].isMinorFamily;
  const intervals = isMinor ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9];
  return intervals.map((step) => (keyIndex + step) % 12);
}

/** Returns the b5 blue note pitch-class index relative to `keyIndex`. */
export function getBlueNoteIndex(keyIndex: number): number {
  return (keyIndex + 6) % 12;
}

/** Returns the triad chord tones (1, b3/3, 5) for the key and scale family. */
export function getChordTones(keyIndex: number, scaleType: ScaleType): number[] {
  const isMinor = SCALE_DEFINITIONS[scaleType].isMinorFamily;
  const third = isMinor ? 3 : 4;
  return [keyIndex % 12, (keyIndex + third) % 12, (keyIndex + 7) % 12];
}

/** Returns the interval label (e.g. '1', 'b3', '5') of `noteIndex` relative to `rootIndex`. */
export function getIntervalName(noteIndex: number, rootIndex: number): string {
  return INTERVAL_NAMES[(noteIndex - rootIndex + 12) % 12] ?? '1';
}

/** Returns [minFret, maxFret] for the primary CAGED shape window on the neck. */
export function getShapeFretWindow(
  shape: CagedShape,
  keyIndex: number,
  scaleType: ScaleType,
): [number, number] {
  const isMinor = SCALE_DEFINITIONS[scaleType].isMinorFamily;
  const effectiveKey = isMinor ? (keyIndex + 3) % 12 : keyIndex;
  const baseFret = (SHAPE_BASES[shape] + effectiveKey) % 12;
  return [baseFret, baseFret + 4];
}

/** Returns true if `(stringIndex, fret)` falls inside the single primary CAGED shape window. */
export function isInPrimaryShapeWindow(
  stringIndex: number,
  fret: number,
  shape: CagedShape,
  keyIndex: number,
  scaleType: ScaleType,
): boolean {
  const [low, high] = getShapeFretWindow(shape, keyIndex, scaleType);
  if (fret < low || fret > high) return false;
  const isCShapeException = shape === 'C' && stringIndex === 2 && fret === low + 4;
  return !isCShapeException;
}

/** Returns true if `(stringIndex, fret)` falls inside the given CAGED shape in any octave. */
export function isInShapeWindow(
  stringIndex: number,
  fret: number,
  shape: CagedShape,
  keyIndex: number,
  scaleType: ScaleType,
): boolean {
  const [low, high] = getShapeFretWindow(shape, keyIndex, scaleType);
  return [-12, 0, 12].some((offset) => {
    if (fret < low + offset || fret > high + offset) return false;
    const isCShapeException = shape === 'C' && stringIndex === 2 && fret === low + offset + 4;
    return !isCShapeException;
  });
}

/** Formats a key and scale into a concise human label, e.g. "E Minor Pentatonic". */
export function formatScaleTitle(keyIndex: number, scaleType: ScaleType): string {
  const noteName = NOTES[keyIndex] ?? 'E';
  return `${noteName} ${SCALE_DEFINITIONS[scaleType].label}`;
}
