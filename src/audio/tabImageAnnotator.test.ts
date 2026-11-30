import { describe, expect, it } from 'vitest';
import { detectTabSystemsInRgba } from './tabImageAnnotator';

describe('tabImageAnnotator (6-line guitar TAB staff detector)', () => {
  it('detects exact 6 horizontal staff lines across multiple systems on a white page canvas', () => {
    const width = 400;
    const height = 360;
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.fill(255); // solid white background

    const drawStaff = (topY: number, spacing: number, leftX: number, rightX: number) => {
      for (let s = 0; s < 6; s++) {
        const y = topY + s * spacing;
        for (let x = leftX; x <= rightX; x++) {
          const i = (y * width + x) * 4;
          rgba[i] = 40;
          rgba[i + 1] = 40;
          rgba[i + 2] = 40;
        }
      }
    };

    // System 1 (full width) + System 2 (short 1-bar coda)
    drawStaff(50, 14, 20, 380);
    drawStaff(210, 14, 20, 120);

    const systems = detectTabSystemsInRgba(rgba, width, height);
    expect(systems).toHaveLength(2);
    expect(systems[0]!.lineYs).toEqual([50, 64, 78, 92, 106, 120]);
    expect(systems[1]!.lineYs).toEqual([210, 224, 238, 252, 266, 280]);
    expect(systems[0]!.cropBottomY).toBeLessThanOrEqual(systems[1]!.cropTopY);
  });
});
