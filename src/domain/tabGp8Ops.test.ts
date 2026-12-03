import { describe, expect, it } from 'vitest';
import { createBlankTabDocument, setFretAtCursor, updateMeasureMeta } from './tabBuilder';
import { buildPlaybackBarOrder, copyStepsToClipboard } from './tabAuthoringOps';
import {
  detectChordNameFromNotes,
  pasteEffectsOnlyAtCursor,
  rippleDeleteBeat,
  rippleInsertBeat,
  scaleSelectionDurations,
  setColumnBrush,
  setColumnDynamic,
  setNoteFade,
  setNoteSlideKind,
  setNoteTremoloPick,
  setNoteTuplet,
  setNoteWhammy,
  smartTransposeNotes,
  toggleDoubleDottedNotes,
  toggleNoteFlag,
  toggleNoteTrill,
  toggleSmartLegato,
} from './tabGp8Ops';

describe('tabGp8Ops', () => {
  it('auto-infers Hammer-On vs Pull-Off in toggleSmartLegato', () => {
    const doc = createBlankTabDocument('Legato', null, 120);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, 5, '1/8');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 2, stringIndex: 2 }, 7, '1/8');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 4, stringIndex: 2 }, 5, '1/8');

    bars = toggleSmartLegato(bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, null);
    expect(bars[0]!.columns[0]!.notes[0]!.technique).toBe('h');

    bars = toggleSmartLegato(bars, { barIndex: 0, stepInBar: 2, stringIndex: 2 }, null);
    expect(bars[0]!.columns[2]!.notes[0]!.technique).toBe('p');

    // Toggling again turns legato off
    bars = toggleSmartLegato(bars, { barIndex: 0, stepInBar: 2, stringIndex: 2 }, null);
    expect(bars[0]!.columns[2]!.notes[0]!.technique).toBeUndefined();
  });

  it('detects guitar chords accurately (power, minor, major, 7th, slash)', () => {
    const doc = createBlankTabDocument('Chords', null, 120);
    // E5 power chord: low E (str 5) fret 0, A (str 4) fret 2, D (str 3) fret 2
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 0, '1/4');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 }, 2, '1/4');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 3 }, 2, '1/4');
    expect(detectChordNameFromNotes(bars[0]!.columns[0]!.notes)).toBe('E5');

    // Add G (str 2 fret 0) -> Em!
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, 0, '1/4');
    expect(detectChordNameFromNotes(bars[0]!.columns[0]!.notes)).toBe('Em');
  });

  it('supports ripple insert/delete, duration scaling, and Paste Effects Only', () => {
    const doc = createBlankTabDocument('Ripple', null, 120);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 3, '1/8');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 2, stringIndex: 5 }, 5, '1/8');

    bars = rippleInsertBeat(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 });
    expect(bars[0]!.columns[0]!.notes).toHaveLength(0);
    expect(bars[0]!.columns[1]!.notes[0]!.fret).toBe(3);
    expect(bars[0]!.columns[3]!.notes[0]!.fret).toBe(5);

    bars = rippleDeleteBeat(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 });
    expect(bars[0]!.columns[0]!.notes[0]!.fret).toBe(3);

    bars = scaleSelectionDurations(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, null, 2);
    expect(bars[0]!.columns[0]!.notes[0]!.durationSteps).toBe(4);

    // Apply effects to step 0, copy, then Paste Effects Only onto step 2
    bars = toggleNoteFlag(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, null, 'staccato');
    bars = setNoteWhammy(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, null, 'dive');
    const clip = copyStepsToClipboard(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, null)!;
    bars = pasteEffectsOnlyAtCursor(bars, { barIndex: 0, stepInBar: 2, stringIndex: 5 }, clip);
    expect(bars[0]!.columns[2]!.notes[0]!.fret).toBe(5);
    expect(bars[0]!.columns[2]!.notes[0]!.staccato).toBe(true);
    expect(bars[0]!.columns[2]!.notes[0]!.whammy).toBe('dive');
  });

  it('transposes chromatically with smart string re-voicing and diatonically in key', () => {
    const doc = createBlankTabDocument('Transpose', null, 120);
    // Open A string (str 4, fret 0, MIDI 45). Chromatic -2 -> MIDI 43 (low E string fret 3!)
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 }, 0, '1/4');
    bars = smartTransposeNotes(bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 }, null, {
      mode: 'chromatic',
      amount: -2,
    });
    expect(bars[0]!.columns[0]!.notes[0]!.stringIndex).toBe(5);
    expect(bars[0]!.columns[0]!.notes[0]!.fret).toBe(3);
    expect(bars[0]!.columns[0]!.notes[0]!.midiNote).toBe(43);

    // Diatonic +1 in C Major from G (MIDI 43) -> A (MIDI 45)
    bars = smartTransposeNotes(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, null, {
      mode: 'diatonic',
      amount: 1,
      keySignature: 'C',
    });
    expect(bars[0]!.columns[0]!.notes[0]!.midiNote).toBe(45);
  });

  it('toggles GP8 articulations, dynamics, brushes, and expands D.S. al Coda roadmaps', () => {
    const doc = createBlankTabDocument('Roadmap', null, 120);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 1 }, 12, '1/4');
    const cur = { barIndex: 0, stepInBar: 0, stringIndex: 1 };
    bars = toggleDoubleDottedNotes(bars, cur, null);
    bars = setNoteTuplet(bars, cur, null, 5);
    bars = setNoteSlideKind(bars, cur, null, 'legato');
    bars = setNoteTremoloPick(bars, cur, null, '1/32');
    bars = toggleNoteTrill(bars, cur, null, 15);
    bars = setNoteFade(bars, cur, null, 'swell');
    bars = setColumnDynamic(bars, cur, null, 'ff');
    bars = setColumnBrush(bars, cur, null, 'arpeggio-down');

    const n = bars[0]!.columns[0]!.notes[0]!;
    expect(n.doubleDotted).toBe(true);
    expect(n.tuplet).toBe(5);
    expect(n.slideKind).toBe('legato');
    expect(n.tremoloPick).toBe('1/32');
    expect(n.trillFret).toBe(15);
    expect(n.fade).toBe('swell');
    expect(bars[0]!.columns[0]!.dynamic).toBe('ff');
    expect(bars[0]!.columns[0]!.brush).toBe('arpeggio-down');

    // Bar 0 -> Bar 1 (Segno) -> Bar 2 (To Coda) -> Bar 3 (D.S. al Coda) -> Bar 4 (Coda)
    bars = [...bars, { ...doc.bars[3]!, index: 4, barNumber: 5 }];
    bars = updateMeasureMeta(bars, 1, { roadmap: 'segno' });
    bars = updateMeasureMeta(bars, 2, { roadmap: 'to-coda' });
    bars = updateMeasureMeta(bars, 3, { roadmap: 'ds-al-coda' });
    bars = updateMeasureMeta(bars, 4, { roadmap: 'coda' });

    expect(buildPlaybackBarOrder(bars)).toEqual([0, 1, 2, 3, 1, 2, 4]);
  });
});
