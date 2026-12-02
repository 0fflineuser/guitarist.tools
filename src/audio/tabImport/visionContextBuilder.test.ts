import { describe, expect, it } from 'vitest';
import { structuredBarsToTabBars } from '../../domain/tabModel';
import {
  formatLocalOmrDraft,
  formatPriorStripContext,
  isDarkModeRgba,
} from './visionContextBuilder';

describe('visionContextBuilder (LEGATO 2 OMR-as-Context, prior-strip carry-over, dark-mode detection)', () => {
  it('detects dark-mode screenshots versus light-mode rendered pages', () => {
    const darkRgba = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < 100; i++) {
      darkRgba[i * 4] = 24;
      darkRgba[i * 4 + 1] = 28;
      darkRgba[i * 4 + 2] = 34;
      darkRgba[i * 4 + 3] = 255;
    }
    const lightRgba = new Uint8ClampedArray(100 * 4).fill(250);

    expect(isDarkModeRgba(darkRgba, 10, 10)).toBe(true);
    expect(isDarkModeRgba(lightRgba, 10, 10)).toBe(false);
  });

  it('formats local rasterTabOmr bars into compact fret/string anchor text with low-confidence warning', () => {
    const draft = formatLocalOmrDraft(
      [
        {
          steps: 8,
          notes: [
            { s: 5, f: 0, t: 0, k: 'pm' },
            { s: 4, f: 7, t: 2 },
            { s: 5, f: 7, t: 2 },
            { s: 6, f: 5, t: 2 },
            { s: 3, f: 0, t: 4, dead: true },
          ],
        },
        { steps: 8, notes: [] },
      ],
      2,
    );

    expect(draft).toContain('Bar 1: 5:0(pm) 4:7+5:7+6:5 3:X');
    expect(draft).toContain('Bar 2: (rest/empty)');
    expect(draft).toContain('2 glyph(s) had low local CNN confidence');
  });

  it('returns undefined when local OMR detected zero bars', () => {
    expect(formatLocalOmrDraft([])).toBeUndefined();
  });

  it('formats left-truncated prior-strip continuity with bar number, compound meter, active BPM, section, and trailing notes', () => {
    const priorBars = structuredBarsToTabBars([
      {
        barNumber: 108,
        section: 'Solo 1',
        bpm: 164,
        beats: 6,
        beatType: 8,
        steps: 12,
        notes: [{ s: 3, f: 14, t: 0, d: 4 }],
      },
      {
        barNumber: 109,
        beats: 6,
        beatType: 8,
        steps: 12,
        notes: [
          { s: 2, f: 15, t: 0, d: 6 },
          { s: 2, f: 17, t: 10, d: 2 },
          { s: 1, f: 17, t: 10, d: 2 },
        ],
      },
    ]);

    const ctx = formatPriorStripContext(priorBars);
    expect(ctx).toContain('Last bar transcribed: #109');
    expect(ctx).toContain('meter=6/8');
    expect(ctx).toContain('steps=12');
    expect(ctx).toContain('active_bpm=164');
    expect(ctx).toContain('active_section="Solo 1"');
    expect(ctx).toContain('s2:f17');
    expect(ctx).toContain('s1:f17');
  });
});
