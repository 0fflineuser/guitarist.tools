import { describe, expect, it } from 'vitest';
import { createBlankTabDocument, setFretAtCursor } from './tabBuilder';
import { addTrackToDocument } from './tabTracks';
import { toggleBarRepeat, toggleDeadNoteAtCursor, toggleHarmonic } from './tabAuthoringOps';
import { exportTabDocumentToAscii, exportTabDocumentToMusicXml } from './tabExporters';

describe('tabExporters (MusicXML for Guitar Pro & ASCII)', () => {
  it('exports multi-track MusicXML with tunings, frets, dead notes, harmonics, and repeats', () => {
    let doc = createBlankTabDocument('Iron Study', 'Guitarist Tools', 150);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, 12, '1/8');
    bars = toggleHarmonic(bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, null, 'natural');
    bars = toggleDeadNoteAtCursor(bars, { barIndex: 0, stepInBar: 2, stringIndex: 5 }, '1/16');
    bars = toggleBarRepeat(bars, 0, 'start');
    bars = toggleBarRepeat(bars, 0, 'end');
    doc = { ...doc, bars };
    doc = addTrackToDocument(doc, 'Lead Harmony', 'lead');

    const xml = exportTabDocumentToMusicXml(doc);
    expect(xml).toContain('<score-partwise version="4.0">');
    expect(xml).toContain('<work-title>Iron Study</work-title>');
    expect(xml).toContain('<part-name>Lead Harmony</part-name>');
    expect(xml).toContain('<fret>12</fret>');
    expect(xml).toContain('<harmonic><natural/></harmonic>');
    expect(xml).toContain('<notehead>x</notehead>');
    expect(xml).toContain('<repeat direction="forward"/>');
    expect(xml).toContain('<repeat direction="backward" times="2"/>');

    const ascii = exportTabDocumentToAscii(doc);
    expect(ascii).toContain('Iron Study');
    expect(ascii).toContain('[Lead Harmony]');
  });
});
