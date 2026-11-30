import { describe, expect, it } from 'vitest';
import { createStarterTabSongs, parseAsciiTabToBars } from './tabModel';

describe('tabModel ASCII parser and starter songs', () => {
  it('should parse multi-bar 6-string ASCII tabs including chords and two-digit frets', () => {
    const ascii = `e|----------------|--------12--15--|
B|----------------|----12----------|
G|--------5---7---|----------------|
D|--------5---7---|----------------|
A|----3---3---5---|----------------|
E|0-0-------------|----------------|`;

    const bars = parseAsciiTabToBars(ascii);
    expect(bars).toHaveLength(2);

    const bar1Notes = bars[0]!.columns.flatMap((c) => c.notes);
    expect(bar1Notes.some((n) => n.stringIndex === 5 && n.fret === 0 && n.midiNote === 40)).toBe(true);
    // Power chord C5 stacked on A-3, D-5, G-5 in the same column
    const hasStackedChord = bars[0]!.columns.some((c) => c.notes.length >= 3);
    expect(hasStackedChord).toBe(true);

    const bar2Notes = bars[1]!.columns.flatMap((c) => c.notes);
    expect(bar2Notes.some((n) => n.stringIndex === 0 && n.fret === 15 && n.midiNote === 79)).toBe(true);
  });

  it('should provide ready-to-play multi-track demo songs', () => {
    const demos = createStarterTabSongs();
    expect(demos.length).toBeGreaterThanOrEqual(2);
    expect(demos[0]!.tracks.length).toBe(2);
    expect(demos[0]!.tracks[0]!.bars.length).toBeGreaterThan(0);
  });
});
