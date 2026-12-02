import { describe, expect, it } from 'vitest';
import { structuredBarsToTabBars } from './tabModel';
import { computeBarRhythmGeometry } from './tabRhythmGeometry';

describe('tabRhythmGeometry', () => {
  it('beams consecutive 8th notes across beats 1-2 in 4/4 (matching Supersonic Chorus Bar 37)', () => {
    const [bar] = structuredBarsToTabBars([
      {
        barNumber: 37,
        steps: 16,
        notes: [
          { s: 5, f: 4, t: 0, d: 2 },
          { s: 4, f: 2, t: 2, d: 2 },
          { s: 5, f: 4, t: 4, d: 2 },
          { s: 5, f: 2, t: 6, d: 4 },
          { s: 5, f: 0, t: 10, d: 4 },
          { s: 5, f: 0, t: 14, d: 2 },
        ],
      },
    ]);

    const geom = computeBarRhythmGeometry(bar!.columns, 16, 4, 188, 1);

    // Notes at steps 0, 2, 4 share ONE primary beam (not broken into [0,2] + flagged 4)
    expect(geom.beams).toHaveLength(1);
    expect(geom.beams[0]!.x2).toBeGreaterThan(geom.beams[0]!.x1 * 4);
    // Only step 14 gets a single curved 8th flag
    expect(geom.flags).toHaveLength(1);
    expect(geom.stems).toHaveLength(6);
  });

  it('marks dotted 8th and dotted quarter stems with augmentation dots and omits whole-note stems', () => {
    const [bar] = structuredBarsToTabBars([
      {
        barNumber: 45,
        steps: 16,
        notes: [
          { s: 3, f: 16, t: 4, d: 3 }, // dotted 8th
          { s: 3, f: 14, t: 10, d: 6 }, // dotted quarter
        ],
      },
    ]);
    const [wholeBar] = structuredBarsToTabBars([
      {
        barNumber: 13,
        steps: 16,
        notes: [{ s: 4, f: 4, t: 0, d: 16, tie: true }],
      },
    ]);

    const geom = computeBarRhythmGeometry(bar!.columns, 16, 4, 188, 1);
    expect(geom.stems).toHaveLength(2);
    expect(geom.stems.every((s) => s.isDotted)).toBe(true);

    const wholeGeom = computeBarRhythmGeometry(wholeBar!.columns, 16, 4, 188, 1);
    expect(wholeGeom.stems).toHaveLength(0);
    expect(wholeGeom.beams).toHaveLength(0);
    expect(wholeGeom.flags).toHaveLength(0);
  });
});
