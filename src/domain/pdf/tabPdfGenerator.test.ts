import { describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildVerifiedRunToTheHillsBars, buildVerifiedSeekAndDestroyBars } from '../../data/verifiedTabs';
import { createDefaultTabLibrary } from '../tabBuilder';
import { createStarterTabSongs, structuredBarsToTabBars } from '../tabModel';
import { getTuningConfigByPresetId } from '../tuning';
import { generateTabPdf } from './tabPdfGenerator';
import {
  buildPdfFilename,
  customTabToPdfDocument,
  DEFAULT_GUITAR_TUNING,
  uploadedSongToPdfDocument,
} from './types';

async function extractPdfPagesText(bytes: Uint8Array): Promise<string[]> {
  const loadingTask = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  const doc = await loadingTask.promise;
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    pages.push(text);
    page.cleanup();
  }
  await loadingTask.destroy();
  return pages;
}

describe('tabPdfGenerator', () => {
  it('should sanitize song and track names into safe PDF filenames', () => {
    expect(buildPdfFilename('Seek And Destroy', 'Rhythm Guitar')).toBe(
      'Seek-And-Destroy-Rhythm-Guitar.pdf',
    );
    expect(buildPdfFilename('Gallop Riff', 'Gallop Riff')).toBe('Gallop-Riff.pdf');
    expect(buildPdfFilename('Motörhead: Ace / Spades?')).toBe('Motorhead-Ace-Spades.pdf');
  });

  it('should render full 259-bar Ultimate Guitar verified tab with metadata, sections, techniques, and guitarist.tools footers', async () => {
    const bars = buildVerifiedSeekAndDestroyBars();
    const { bytes, pageCount } = generateTabPdf({
      title: 'Seek And Destroy',
      artist: 'Metallica',
      tuning: DEFAULT_GUITAR_TUNING,
      bpm: 140,
      tracks: [
        {
          name: 'Rhythm Guitar',
          role: 'rhythm',
          bpm: 140,
          bars,
        },
      ],
    });

    const asciiHead = new TextDecoder('latin1').decode(bytes.subarray(0, 8));
    expect(asciiHead).toBe('%PDF-1.4');
    expect(pageCount).toBeGreaterThanOrEqual(4);

    const pageTexts = await extractPdfPagesText(bytes);
    expect(pageTexts).toHaveLength(pageCount);

    const firstPage = pageTexts[0]!;
    expect(firstPage).toContain('Seek And Destroy');
    expect(firstPage).toContain('Metallica');
    expect(firstPage).toContain(`Rhythm Guitar · ${bars.length} bars · 140 BPM`);
    expect(firstPage).toContain('Tuning: Standard E (E A D G B E)');
    expect(firstPage).toContain('Intro 1');
    expect(firstPage).toContain('P.M.');
    expect(firstPage).toContain('(7)');
    // BPM and bar count should appear only once in the header (no duplicate track banner)
    expect(firstPage.match(/140 BPM/g)).toHaveLength(1);
    expect(firstPage.match(new RegExp(`${bars.length} bars`, 'g'))).toHaveLength(1);

    const allText = pageTexts.join('\n');
    expect(allText).toContain('= 208');
    expect(allText).toContain('H');
    expect(allText).toContain('P');

    for (let i = 0; i < pageTexts.length; i++) {
      expect(pageTexts[i]).toContain('Exported from');
      expect(pageTexts[i]).toContain('guitarist.tools');
      expect(pageTexts[i]).toContain(`Page ${i + 1} of ${pageCount}`);
    }

    const rawPdf = new TextDecoder('latin1').decode(bytes);
    expect(rawPdf).toContain('/URI (https://guitarist.tools)');
  });

  it('should render mid-song time signature changes (5/4), unison bends, and tempo changes cleanly', async () => {
    const bars = buildVerifiedRunToTheHillsBars();
    const { bytes, pageCount } = generateTabPdf({
      title: 'Run To The Hills',
      artist: 'Iron Maiden',
      bpm: 120,
      tracks: [{ name: 'Lead Guitar', role: 'lead', bpm: 120, bars }],
    });

    const pageTexts = await extractPdfPagesText(bytes);
    expect(pageTexts).toHaveLength(pageCount);
    const fullText = pageTexts.join('\n');
    expect(fullText).toContain('Run To The Hills');
    expect(fullText).toContain('Iron Maiden');
    expect(fullText).toContain('= 180');
    expect(fullText).toContain('full');
    expect(fullText).toContain('Interlude');
    expect(fullText).toContain('Outro');
  });

  it('should render multi-track uploaded songs with banners for every track', async () => {
    const starterSong = createStarterTabSongs()[0]!;
    const doc = uploadedSongToPdfDocument(starterSong);
    const { bytes } = generateTabPdf(doc);

    const pageTexts = await extractPdfPagesText(bytes);
    const fullText = pageTexts.join('\n');
    expect(fullText).toContain('Iron Gallop Study (Demo)');
    expect(fullText).toContain('Track 1: Rhythm Guitar');
    expect(fullText).toContain('Track 2: Lead Harmony');
    expect(fullText).toContain('2 tracks');
    expect(fullText).toContain('guitarist.tools');
  });

  it('should export Tab Builder custom documents and raw ASCII fallback with coaching cues', async () => {
    const library = createDefaultTabLibrary();
    const customDoc = customTabToPdfDocument(library.tabs[0]!);
    const customPdf = generateTabPdf(customDoc);
    const customTexts = await extractPdfPagesText(customPdf.bytes);
    expect(customTexts[0]).toContain(library.tabs[0]!.title);
    expect(customTexts[0]).toContain('Exported from');
    expect(customTexts[0]).toContain('guitarist.tools');

    const asciiPdf = generateTabPdf({
      title: 'Warmup ASCII Study',
      subtitle: 'Raw ASCII fallback',
      bpm: 110,
      notes: ['Keep picking hand relaxed near the bridge.', 'Use strict alternate picking.'],
      tracks: [
        {
          name: 'ASCII Track',
          bpm: 110,
          bars: [],
          rawAscii: 'e|---7-10-7---|\nB|-8--------8-|',
        },
      ],
    });
    const asciiTexts = await extractPdfPagesText(asciiPdf.bytes);
    expect(asciiTexts[0]).toContain('Practice Notes & Coaching Cues');
    expect(asciiTexts[0]).toContain('Keep picking hand relaxed near the bridge.');
    expect(asciiTexts[0]).toContain('e|---7-10-7---|');
    expect(asciiTexts[0]).toContain('guitarist.tools');
  });

  it('should render 8-string tablature with custom tuning header and all 8 strings in PDF', async () => {
    const eightStandard = getTuningConfigByPresetId('8-standard')!;
    const bars = structuredBarsToTabBars(
      [
        {
          barNumber: 1,
          section: 'Intro Riff',
          steps: 8,
          notes: [
            { s: 8, f: 0, t: 0, d: 2, k: 'pm' },
            { s: 7, f: 2, t: 2, d: 2 },
            { s: 8, f: 3, t: 4, d: 4 },
          ],
        },
      ],
      eightStandard,
    );

    const { bytes } = generateTabPdf({
      title: 'Meshuggah Groove',
      artist: '8-String Study',
      bpm: 115,
      guitarTuning: eightStandard,
      tracks: [{ name: 'Rhythm Guitar', role: 'rhythm', bpm: 115, guitarTuning: eightStandard, bars }],
    });

    const texts = await extractPdfPagesText(bytes);
    expect(texts[0]).toContain('Meshuggah Groove');
    expect(texts[0]).toContain('8-String Standard F# (F# B E A D G B E)');
    expect(texts[0]).toContain('Intro Riff');
    expect(texts[0]).toContain('Exported from guitarist.tools');
  });
});
