import { describe, expect, it } from 'vitest';
import type { TabBar } from './tabModel';
import {
  computeUniformMeasureWidthPx,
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
  it('gives every measure in a sheet the exact same fixed width regardless of bar density', () => {
    const mixedBars = [
      makeBar(0, 16, [0, 2, 3, 4, 8, 9, 12]),
      makeBar(1, 16, []),
      makeBar(2, 8, [0, 4]),
      makeBar(3, 16, [0, 1, 2, 3, 4, 5, 6, 7]),
    ];

    const systems = packBarsIntoFixedSystems(mixedBars, 1000);
    const allWidths = systems.flatMap((sys) => sys.barWidths);

    expect(new Set(allWidths).size).toBe(1);
    expect(allWidths[0]).toBe(computeUniformMeasureWidthPx(mixedBars));
    expect(systems[0]!.gridTemplateColumns).not.toContain('fr');
  });

  it('uses tighter uniform width for 8th-note sheets than 16th-note sheets', () => {
    const eighthBars = [makeBar(0, 8, [0, 1, 2, 3, 4, 5, 6, 7])];
    const sixteenthBars = [
      makeBar(0, 16, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], 14),
    ];

    const wEighth = computeUniformMeasureWidthPx(eighthBars);
    const wSixteenth = computeUniformMeasureWidthPx(sixteenthBars);

    expect(wEighth).toBeLessThan(wSixteenth);
    expect(wEighth).toBeLessThanOrEqual(170);
    expect(wSixteenth).toBeLessThanOrEqual(260);
  });

  it('packs more identical fixed-size bars onto wider rows without stretching individual bars', () => {
    const bars = Array.from({ length: 12 }, (_, i) =>
      makeBar(i, 8, [0, 1, 2, 3, 4, 5, 6, 7]),
    );

    const narrow = packBarsIntoFixedSystems(bars, 640);
    const wide = packBarsIntoFixedSystems(bars, 1100);

    expect(wide[0]!.bars.length).toBeGreaterThan(narrow[0]!.bars.length);
    expect(wide[0]!.bars.length).toBeGreaterThanOrEqual(6);
    expect(wide[0]!.barWidths[0]).toBe(narrow[0]!.barWidths[0]);
    expect(wide[0]!.gridTemplateColumns).not.toContain('fr');
  });
});
