import type { CagedShape, ScaleType } from './types';
import {
  NOTES,
  NUM_FRETS,
  STRING_MIDI_ROOTS,
  STRING_ROOTS,
  getBlueNoteIndex,
  getChordTones,
  getIntervalName,
  getPentatonicNotes,
  getScaleNotes,
  getShapeFretWindow,
  isInShapeWindow,
} from './music';

export type FretNoteVariant = 'root' | 'scale' | 'blue';

export interface FretNote {
  label: string;
  variant: FretNoteVariant;
  isPentatonic: boolean;
  isChordTone: boolean;
  status?: 'hit' | 'wrong';
  title: string;
}

export type FretNoteGetter = (stringIndex: number, fret: number, midiNote: number) => FretNote | null;

export interface CagedRenderOptions {
  keyIndex: number;
  scaleType: ScaleType;
  shape: CagedShape | 'ALL';
  labelMode: 'notes' | 'intervals';
  showPentatonic: boolean;
  showChord: boolean;
  showBluesNote: boolean;
  playedMidiNotes?: ReadonlySet<number>;
  wrongMidiNote?: number | null;
}

/** Creates a deterministic `<Fretboard>` note resolver for a CAGED shape or full neck. */
export function createCagedNoteGetter(options: CagedRenderOptions): FretNoteGetter {
  const {
    keyIndex,
    scaleType,
    shape,
    labelMode,
    showPentatonic,
    showChord,
    showBluesNote,
    playedMidiNotes,
    wrongMidiNote,
  } = options;
  const scaleSet = new Set(getScaleNotes(keyIndex, scaleType));
  const pentatonicSet = new Set(getPentatonicNotes(keyIndex, scaleType));
  const chordSet = new Set(getChordTones(keyIndex, scaleType));
  const blueNote = getBlueNoteIndex(keyIndex);

  return (stringIndex, fret, midiNote) => {
    const stringRoot = STRING_ROOTS[stringIndex];
    if (stringRoot === undefined) return null;

    const noteIndex = (stringRoot + fret) % 12;
    const inWindow = shape === 'ALL' || isInShapeWindow(stringIndex, fret, shape, keyIndex, scaleType);

    const isBlueOverlay = showBluesNote && noteIndex === blueNote;
    const isInScale = scaleSet.has(noteIndex);
    const isTarget = inWindow && (isInScale || isBlueOverlay);
    const isWrongLive = !isTarget && wrongMidiNote === midiNote && inWindow;

    if (!isTarget && !isWrongLive) return null;

    const variant: FretNoteVariant =
      noteIndex === keyIndex
        ? 'root'
        : noteIndex === blueNote && (showBluesNote || scaleType === 'blues')
          ? 'blue'
          : 'scale';

    const noteName = NOTES[noteIndex] ?? '';
    const interval = getIntervalName(noteIndex, keyIndex);
    const status = isWrongLive ? 'wrong' : playedMidiNotes?.has(midiNote) ? 'hit' : undefined;

    return {
      label: labelMode === 'intervals' ? interval : noteName,
      variant,
      isPentatonic: isTarget && showPentatonic && pentatonicSet.has(noteIndex),
      isChordTone: isTarget && showChord && chordSet.has(noteIndex),
      status,
      title: `${noteName} (${interval}) · fret ${fret}`,
    };
  };
}

/** Returns all MIDI note numbers belonging to the primary octave window of a CAGED shape. */
export function getShapePrimaryMidiNotes(
  shape: CagedShape,
  keyIndex: number,
  scaleType: ScaleType,
): Set<number> {
  const scaleSet = new Set(getScaleNotes(keyIndex, scaleType));
  const [low, high] = getShapeFretWindow(shape, keyIndex, scaleType);
  const result = new Set<number>();

  for (let s = 0; s < 6; s++) {
    const rootMidi = STRING_MIDI_ROOTS[s] ?? 40;
    const rootPc = STRING_ROOTS[s] ?? 4;
    for (let f = Math.max(0, low); f <= Math.min(NUM_FRETS, high); f++) {
      const isCException = shape === 'C' && s === 2 && f === low + 4;
      if (!isCException && scaleSet.has((rootPc + f) % 12)) {
        result.add(rootMidi + f);
      }
    }
  }
  return result;
}

/**
 * Resolves a played MIDI note to its canonical target MIDI note in `primaryTargets`,
 * supporting playing the same CAGED shape in either its primary fret window or +/-12 fret octave.
 */
export function matchPlayedMidiToShape(
  playedMidi: number,
  primaryTargets: ReadonlySet<number>,
): number | null {
  if (primaryTargets.has(playedMidi)) return playedMidi;
  if (primaryTargets.has(playedMidi + 12)) return playedMidi + 12;
  if (primaryTargets.has(playedMidi - 12)) return playedMidi - 12;
  return null;
}

/** Finds the `(stringIndex, fret)` inside the active CAGED window matching `midiNote` (or nearest fret). */
export function findFretPositionForMidi(
  midiNote: number,
  shape: CagedShape | 'ALL',
  keyIndex: number,
  scaleType: ScaleType,
): { stringIndex: number; fret: number } | null {
  const [low, high] = shape === 'ALL' ? [0, NUM_FRETS] : getShapeFretWindow(shape, keyIndex, scaleType);
  const center = (low + high) / 2;

  let bestInWindow: { stringIndex: number; fret: number; dist: number } | null = null;
  let bestAny: { stringIndex: number; fret: number; dist: number } | null = null;

  for (let s = 0; s < 6; s++) {
    const fret = midiNote - (STRING_MIDI_ROOTS[s] ?? 40);
    if (fret < 0 || fret > NUM_FRETS) continue;
    const dist = Math.abs(fret - center);
    if (!bestAny || dist < bestAny.dist) {
      bestAny = { stringIndex: s, fret, dist };
    }
    if (shape === 'ALL' || isInShapeWindow(s, fret, shape, keyIndex, scaleType)) {
      if (!bestInWindow || dist < bestInWindow.dist) {
        bestInWindow = { stringIndex: s, fret, dist };
      }
    }
  }

  const chosen = bestInWindow ?? bestAny;
  return chosen ? { stringIndex: chosen.stringIndex, fret: chosen.fret } : null;
}

/** Returns the best fret to center the horizontal fretboard scroll on for a CAGED shape. */
export function getShapeFocusFret(shape: CagedShape | 'ALL', keyIndex: number, scaleType: ScaleType): number {
  if (shape === 'ALL') return 5;
  const [low, high] = getShapeFretWindow(shape, keyIndex, scaleType);
  return Math.round((low + high) / 2);
}
