import { describe, expect, it } from 'vitest';
import { createBlankTabDocument, setDurationAtCursor, setFretAtCursor } from './tabBuilder';
import { structuredBarsToTabBars } from './tabModel';
import { validateTabBar, validateTabBars } from './tabValidation';

describe('tabValidation', () => {
  it('accepts full and partial measures whose note durations fit within 1 bar', () => {
    const [fullBar, chordBar] = structuredBarsToTabBars([
      {
        barNumber: 1,
        steps: 16,
        notes: [
          { s: 5, f: 0, t: 0, d: 4 },
          { s: 5, f: 2, t: 4, d: 4 },
          { s: 5, f: 3, t: 8, d: 4 },
          { s: 5, f: 5, t: 12, d: 4 },
        ],
      },
      {
        barNumber: 2,
        steps: 16,
        notes: [
          // Simultaneous 3-note power chord counts once (8 steps = 2 beats)
          { s: 6, f: 3, t: 0, d: 8 },
          { s: 5, f: 5, t: 0, d: 8 },
          { s: 4, f: 5, t: 0, d: 8 },
        ],
      },
    ]);

    expect(validateTabBar(fullBar!).isValid).toBe(true);
    expect(validateTabBar(chordBar!).isValid).toBe(true);
    expect(validateTabBars([fullBar!, chordBar!]).invalidBars).toHaveLength(0);
  });

  it('flags measures whose note durations sum to more than 1 full bar', () => {
    const [overflowBar] = structuredBarsToTabBars([
      {
        barNumber: 1,
        steps: 16,
        notes: [
          { s: 5, f: 0, t: 0, d: 8 }, // 1/2
          { s: 5, f: 2, t: 4, d: 8 }, // 1/2
          { s: 5, f: 3, t: 8, d: 4 }, // 1/4 -> sum = 5/4 > 1
        ],
      },
    ]);

    const res = validateTabBar(overflowBar!);
    expect(res.isValid).toBe(false);
    expect(res.usedFraction).toBeGreaterThan(1);
    expect(res.badgeLabel).toBe('5/4');
    expect(res.message).toContain('exceeds 4/4');
  });

  it('flags a measure when a late note duration spills past the barline', () => {
    const doc = createBlankTabDocument('Spill Test', null, 120);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 12, stringIndex: 3 }, 7, '1/4');
    bars = setDurationAtCursor(bars, { barIndex: 0, stepInBar: 12, stringIndex: 3 }, '1/2');

    const res = validateTabBar(bars[0]!);
    expect(res.isValid).toBe(false);
    expect(res.badgeLabel).toBe('>4/4');
  });
});
