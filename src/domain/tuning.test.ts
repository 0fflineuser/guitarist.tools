import { describe, expect, it } from 'vitest';
import { createInitialPracticeData } from '../state/storage';
import { parseBackup, serializeBackup } from './backup';
import { createCagedNoteGetter, getShapePrimaryMidiNotes } from './caged';
import { buildLegatoSteps } from './legato';
import { createBlankTabDocument, moveCursor, setFretAtCursor } from './tabBuilder';
import {
  barsToAsciiTab,
  parseAsciiTabToBars,
  recomputeBarsMidiForTuning,
  structuredBarsToTabBars,
} from './tabModel';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  formatTuningNotesLowToHigh,
  formatTuningSummary,
  getDefaultTuningForStringCount,
  getTuningConfigByPresetId,
  getTuningStringLabels,
  getTuningStringsLowToHigh,
  normalizeGuitarTuning,
  setTuningStringMidi,
} from './tuning';

describe('guitar tuning and 6/7/8-string support', () => {
  it('should default to 6-string Standard E and format labels cleanly for 6, 7, and 8 strings', () => {
    expect(DEFAULT_GUITAR_TUNING_CONFIG.stringCount).toBe(6);
    expect(DEFAULT_GUITAR_TUNING_CONFIG.presetId).toBe('6-standard');
    expect(formatTuningNotesLowToHigh(DEFAULT_GUITAR_TUNING_CONFIG)).toBe('E A D G B E');
    expect(getTuningStringLabels(DEFAULT_GUITAR_TUNING_CONFIG)).toEqual(['e', 'B', 'G', 'D', 'A', 'E']);

    const sevenStr = getDefaultTuningForStringCount(7);
    expect(sevenStr.stringCount).toBe(7);
    expect(formatTuningNotesLowToHigh(sevenStr)).toBe('B E A D G B E');
    expect(getTuningStringsLowToHigh(sevenStr)[0]?.label).toBe('B1');

    const eightStr = getDefaultTuningForStringCount(8);
    expect(eightStr.stringCount).toBe(8);
    expect(formatTuningNotesLowToHigh(eightStr)).toBe('F# B E A D G B E');
    expect(formatTuningSummary(eightStr)).toBe('8-String Standard F# (F# B E A D G B E)');
    expect(getTuningStringsLowToHigh(eightStr)[0]?.label).toBe('F#1');
  });

  it('should detect matching presets when fine-tuning individual strings and fall back to custom otherwise', () => {
    const dropD = setTuningStringMidi(DEFAULT_GUITAR_TUNING_CONFIG, 5, 38);
    expect(dropD.presetId).toBe('6-drop-d');
    expect(formatTuningNotesLowToHigh(dropD)).toBe('D A D G B E');

    const custom = setTuningStringMidi(dropD, 4, 43);
    expect(custom.presetId).toBe('custom');
    expect(formatTuningSummary(custom)).toBe('6-String Custom (D G D G B E)');
  });

  it('should parse, serialize, edit, and recompute MIDI pitches accurately across 7- and 8-string tabs', () => {
    const eightStandard = getTuningConfigByPresetId('8-standard')!;
    const dropE8 = getTuningConfigByPresetId('8-drop-e')!;

    const ascii8 = `e |--------------------------------|
B |--------------------------------|
G |--------------------------------|
D |--------------------------------|
A |--------------------------------|
E |--------------------------------|
B |--------2-----------------------|
F#|0---0-------3-------------------|`;

    const bars = parseAsciiTabToBars(ascii8, eightStandard);
    expect(bars).toHaveLength(1);
    const notes = bars[0]!.columns.flatMap((c) => c.notes);
    expect(notes.some((n) => n.stringIndex === 7 && n.fret === 0 && n.midiNote === 30)).toBe(true);
    expect(notes.some((n) => n.stringIndex === 6 && n.fret === 2 && n.midiNote === 37)).toBe(true);

    // Retuning 8th string F#1 -> E1 updates open 8th string MIDI from 30 -> 28
    const retuned = recomputeBarsMidiForTuning(bars, dropE8);
    const retunedNotes = retuned[0]!.columns.flatMap((c) => c.notes);
    expect(retunedNotes.some((n) => n.stringIndex === 7 && n.fret === 0 && n.midiNote === 28)).toBe(true);

    // Downsizing 8-string -> 6-string cleanly drops string 7 & 8 notes
    const downsized = recomputeBarsMidiForTuning(bars, DEFAULT_GUITAR_TUNING_CONFIG);
    const downsizedNotes = downsized[0]!.columns.flatMap((c) => c.notes);
    expect(downsizedNotes.every((n) => n.stringIndex < 6)).toBe(true);

    const renderedAscii = barsToAsciiTab(bars, eightStandard);
    expect(renderedAscii.split('\n')).toHaveLength(8);
    expect(renderedAscii).toContain('F#|');

    // Tab Builder cursor movement and fret placement on 7-string Drop A
    const dropA7 = getTuningConfigByPresetId('7-drop-a')!;
    const doc = createBlankTabDocument('7-String Djent', null, 130, dropA7);
    const moved = moveCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 0, 1, 7);
    expect(moved.stringIndex).toBe(6);
    const edited = setFretAtCursor(doc.bars, moved, 0, '1/8', dropA7);
    const placed = edited[0]!.columns[0]!.notes[0]!;
    expect(placed.stringIndex).toBe(6);
    expect(placed.midiNote).toBe(33); // A1
  });

  it('should apply custom tunings across CAGED fretboard, legato drills, and JSON backups', () => {
    const sevenStandard = getTuningConfigByPresetId('7-standard')!;
    const getNote = createCagedNoteGetter({
      keyIndex: 11, // B
      scaleType: 'minor',
      shape: 'ALL',
      labelMode: 'notes',
      showPentatonic: true,
      showChord: false,
      showBluesNote: false,
      tuning: sevenStandard,
    });
    const open7th = getNote(6, 0, 35);
    expect(open7th?.label).toBe('B');
    expect(open7th?.variant).toBe('root');

    const shapeMidi = getShapePrimaryMidiNotes('E', 11, 'minor', sevenStandard);
    expect(shapeMidi.size).toBeGreaterThan(0);

    const legato7 = buildLegatoSteps('scale-3nps', 5, 2, sevenStandard);
    expect(legato7).toHaveLength(21); // 7 strings × 3 notes per string
    expect(legato7[0]?.stringIndex).toBe(6);
    expect(legato7[0]?.midiNote).toBe(40); // B1 + 5 frets = E2

    const initial = { ...createInitialPracticeData(), guitarTuning: sevenStandard };
    const parsed = parseBackup(serializeBackup(initial), createInitialPracticeData());
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.guitarTuning).toEqual(sevenStandard);
    }

    // Legacy normalization safely falls back to 6-string Standard E
    expect(normalizeGuitarTuning(undefined)).toEqual(DEFAULT_GUITAR_TUNING_CONFIG);

    // Structured bars support 8 strings cleanly
    const structured8 = structuredBarsToTabBars(
      [{ steps: 8, notes: [{ s: 8, f: 0, t: 0, d: 2 }] }],
      getTuningConfigByPresetId('8-standard')!,
    );
    expect(structured8[0]?.columns[0]?.notes[0]?.midiNote).toBe(30);
  });
});
