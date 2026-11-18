import {
  NOTES,
  STRING_ROOTS,
  getChordTones,
  getIntervalName,
  getPentatonic,
  getScale,
  getShapeMidiNotes,
  isInShapeWindow,
} from './musicLogic';

/**
 * Builds a `getNote` function for <Fretboard> that renders one CAGED shape.
 *
 * Options:
 * - labelMode: 'notes' | 'intervals'
 * - showPentatonic / showChord: highlight pentatonic and triad notes
 * - playedNotes: MIDI notes played by the user (marks correct/incorrect notes)
 * - targetMidiNotes: every MIDI note of the shape; a played pitch outside it is shown as wrong
 */
export function cagedNoteGetter({
  keyIndex,
  isMinor,
  shape,
  labelMode = 'notes',
  showPentatonic = false,
  showChord = false,
  playedNotes = null,
  targetMidiNotes = null,
}) {
  const scale = getScale(keyIndex, isMinor);
  const pentatonic = getPentatonic(scale, isMinor);
  const chordTones = getChordTones(scale);
  const played = playedNotes ? new Set(playedNotes) : null;

  return (stringIndex, fret, midiNote) => {
    const noteIndex = (STRING_ROOTS[stringIndex] + fret) % 12;
    const isTarget = scale.includes(noteIndex) && isInShapeWindow(stringIndex, fret, shape, keyIndex, isMinor);
    const isPlayed = played?.has(midiNote);
    const isWrongPitch = isPlayed && !isTarget && !targetMidiNotes?.has(midiNote);

    if (!isTarget && !isWrongPitch) return null;
    const result = isPlayed ? (isTarget ? 'correct' : 'incorrect') : undefined;

    return {
      label: labelMode === 'intervals' ? getIntervalName(noteIndex, keyIndex) : NOTES[noteIndex],
      variant: noteIndex === keyIndex && !result ? 'root' : 'scale',
      pentatonic: isTarget && showPentatonic && pentatonic.includes(noteIndex),
      chord: isTarget && showChord && chordTones.includes(noteIndex),
      result,
      title: `${NOTES[noteIndex]} (${getIntervalName(noteIndex, keyIndex)}) · fret ${fret}`,
    };
  };
}

/**
 * Practice targets for a shape: for each octave region, the scale played from
 * the lowest to the highest root and back down again.
 */
export function getPracticeSequences(shape, keyIndex, isMinor) {
  return getShapeMidiNotes(shape, keyIndex, isMinor)
    .map((set) => {
      const sorted = Array.from(set).sort((a, b) => a - b);
      const roots = sorted.filter((n) => n % 12 === keyIndex);
      if (roots.length < 2) return [];
      const run = sorted.filter((n) => n >= roots[0] && n <= roots[roots.length - 1]);
      return [...run, ...run.slice(0, -1).reverse()];
    })
    .filter((seq) => seq.length > 0);
}

/** How many notes of `sequence` were played in order (gaps allowed). */
export function getSequenceProgress(sequence, played) {
  let index = 0;
  for (const note of played) {
    if (note === sequence[index]) {
      index++;
      if (index === sequence.length) break;
    }
  }
  return index;
}
