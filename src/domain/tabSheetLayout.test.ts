import { describe, expect, it } from 'vitest';
import type { TabBar } from './tabModel';
import {
  computeCompactMeasureWidthPx,
  packBarsIntoFixedSystems,
} from './tabSheetLayout';

function makeBar(
  index: number,
  stepsPerBar: number,
  noteSteps: readonly number[],
  fret = 5,
): TabBar {
  return {
    index,
    stepsPerBar,
    beats: 4,
    columns: Array.from({ length: stepsPerBar }, (_, stepInBar) => ({
      id: `b${index}-s${stepInBar}`,
      barIndex: index,
      stepInBar,
      notes: noteSteps.includes(stepInBar)
        ? [{ stringIndex: 4, fret, midiNote: 45 + fret, durationSteps: 1 }]
        : [],
    })),
  };
}

describe('tabSheetLayout', () => {
  it('assigns compact fixed widths by density without stretching', () => {
    const emptyBar = makeBar(0, 8, []);
    const sparseBar = makeBar(1, 8, [0, 4]);
    const eighthBar = makeBar(2, 8, [0, 1, 2, 3, 4, 5, 6, 7]);
    const sixteenthBar = makeBar(3, 16, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], 14);

    const wEmpty = computeCompactMeasureWidthPx(emptyBar);
    const wSparse = computeCompactMeasureWidthPx(sparseBar);
    const wEighth = computeCompactMeasureWidthPx(eighthBar);
    const wSixteenth = computeCompactMeasureWidthPx(sixteenthBar);

    expect(wEmpty).toBeLessThan(wSparse);
    expect(wSparse).toBeLessThan(wEighth);
    expect(wEighth).toBeLessThan(wSixteenth);
    expect(wEighth).toBeLessThanOrEqual(170);
    expect(wSixteenth).toBeLessThanOrEqual(280);
  });

  it('packs more fixed-size bars onto wider rows without changing individual bar widths', () => {
    const bars = Array.from({ length: 12 }, (_, i) =>
      makeBar(i, 8, [0, 1, 2, 3, 4, 5, 6, 7]),
    );

    const narrow = packBarsIntoFixedSystems(bars, 640);
    const wide = packBarsIntoFixedSystems(bars, 1100);

    expect(wide[0]!.bars.length).toBeGreaterThan(narrow[0]!.bars.length);
    expect(wide[0]!.bars.length).toBeGreaterThanOrEqual(5);
    // Individual bar widths remain identical regardless of container width (fixed size, no stretching)
    expect(wide[0]!.barWidths[0]).toBe(narrow[0]!.barWidths[0]);
    expect(wide[0]!.gridTemplateColumns).not.toContain('fr');
  });
});
