export const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const SHAPES = ['C', 'A', 'G', 'E', 'D'];

const MAJOR_INTERVALS = [2, 2, 1, 2, 2, 2, 1];
const MINOR_INTERVALS = [2, 1, 2, 2, 1, 2, 2];

// Base index finger frets for the Key of C
export const SHAPE_BASES = {
  'C': 0,
  'A': 2,
  'G': 4,
  'E': 7,
  'D': 9
};

// Open strings tuning: e, B, G, D, A, E
export const STRING_ROOTS = [
  4,  // 1st string (e)
  11, // 2nd string (B)
  7,  // 3rd string (G)
  2,  // 4th string (D)
  9,  // 5th string (A)
  4   // 6th string (E)
];

// Open strings MIDI note numbers (standard tuning)
export const STRING_MIDI_ROOTS = [
  64, // 1st string (E4)
  59, // 2nd string (B3)
  55, // 3rd string (G3)
  50, // 4th string (D3)
  45, // 5th string (A2)
  40  // 6th string (E2)
];

// Get scale notes (indices)
export function getScale(keyIndex, isMinor) {
  const intervals = isMinor ? MINOR_INTERVALS : MAJOR_INTERVALS;
  let scale = [keyIndex];
  let current = keyIndex;
  for (let i = 0; i < 6; i++) {
    current = (current + intervals[i]) % 12;
    scale.push(current);
  }
  return scale;
}

// Get pentatonic notes (indices) from scale
export function getPentatonic(scale, isMinor) {
  if (isMinor) {
    // Minor pentatonic: 1, 3, 4, 5, 7 (indices 0, 2, 3, 4, 6)
    return [scale[0], scale[2], scale[3], scale[4], scale[6]];
  } else {
    // Major pentatonic: 1, 2, 3, 5, 6 (indices 0, 1, 2, 4, 5)
    return [scale[0], scale[1], scale[2], scale[4], scale[5]];
  }
}

// Returns [minFret, maxFret] bounds for a given shape and key
export function getShapeFretWindow(shape, keyIndex, isMinor) {
  const effectiveKeyIndex = isMinor ? (keyIndex + 3) % 12 : keyIndex;
  const baseFret = (SHAPE_BASES[shape] + effectiveKeyIndex) % 12;
  return [baseFret, baseFret + 4];
}

// Get chord tones (1st, 3rd, 5th) from scale
export function getChordTones(scale) {
  return [scale[0], scale[2], scale[4]];
}

export const NUM_FRETS = 22;

export const INTERVAL_NAMES = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];

/** Interval name of `noteIndex` relative to `rootIndex` (e.g. 'b3'). */
export function getIntervalName(noteIndex, rootIndex) {
  return INTERVAL_NAMES[(noteIndex - rootIndex + 12) % 12];
}

/**
 * Whether a fret position belongs to the given CAGED shape (in any octave).
 * The shape spans a five-fret window; in the C shape the G-string note at the
 * top of the window is played on the B string instead.
 */
export function isInShapeWindow(stringIndex, fret, shape, keyIndex, isMinor) {
  const [low, high] = getShapeFretWindow(shape, keyIndex, isMinor);
  return [-12, 0, 12].some((offset) => {
    if (fret < low + offset || fret > high + offset) return false;
    const isCShapeException = shape === 'C' && stringIndex === 2 && fret === low + offset + 4;
    return !isCShapeException;
  });
}

// Get all absolute MIDI notes for a given shape, key, and scale.
// Returns one Set of MIDI notes per octave region of the shape that fits on the neck.
export function getShapeMidiNotes(shape, keyIndex, isMinor) {
  const scale = getScale(keyIndex, isMinor);
  const [low, high] = getShapeFretWindow(shape, keyIndex, isMinor);

  return [0, 12, -12]
    .map((offset) => {
      const notes = new Set();
      for (let sIndex = 0; sIndex < 6; sIndex++) {
        for (let f = Math.max(0, low + offset); f <= Math.min(NUM_FRETS, high + offset); f++) {
          const isCShapeException = shape === 'C' && sIndex === 2 && f === low + offset + 4;
          if (!isCShapeException && scale.includes((STRING_ROOTS[sIndex] + f) % 12)) {
            notes.add(STRING_MIDI_ROOTS[sIndex] + f);
          }
        }
      }
      return notes;
    })
    .filter((set) => set.size > 0);
}

/**
 * Tab position (string and fret) for a MIDI note. When the previous position is
 * known, prefer the one closest to where the hand already is; otherwise use the
 * lowest fret.
 */
export function getTabPosition(midiNote, previous = null) {
  let best = null;
  let bestScore = Infinity;
  for (let sIndex = 0; sIndex < 6; sIndex++) {
    const fret = midiNote - STRING_MIDI_ROOTS[sIndex];
    if (fret < 0 || fret > NUM_FRETS) continue;
    const score = previous
      ? Math.abs(fret - previous.fret) * 2 + Math.abs(sIndex - previous.stringIndex)
      : fret;
    if (score < bestScore) {
      bestScore = score;
      best = { stringIndex: sIndex, fret };
    }
  }
  return best;
}
