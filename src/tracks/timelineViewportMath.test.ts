import { describe, expect, it } from 'vitest';
import {
  chooseRulerTickIntervalSec,
  computeSectionZoomTarget,
  computeViewportWindow,
  computeZoomedScrollLeft,
  stepTimelineZoom,
} from './timelineViewportMath';

describe('timelineViewportMath', () => {
  it('computes viewport window accurately across scroll and zoom states', () => {
    expect(computeViewportWindow(0, 1000, 1)).toEqual({
      startRatio: 0,
      endRatio: 1,
      spanRatio: 1,
    });

    const mid = computeViewportWindow(1500, 1000, 4);
    expect(mid.startRatio).toBeCloseTo(0.375, 5);
    expect(mid.endRatio).toBeCloseTo(0.625, 5);
    expect(mid.spanRatio).toBeCloseTo(0.25, 5);

    const clampedEnd = computeViewportWindow(99999, 1000, 4);
    expect(clampedEnd.startRatio).toBeCloseTo(0.75, 5);
    expect(clampedEnd.endRatio).toBeCloseTo(1, 5);
  });

  it('keeps the anchored audio timestamp stationary when zooming in and out', () => {
    // At 1x zoom on 1000px viewport, cursor at 250px points to ratio 0.25.
    // Zooming to 4x (contentWidth = 4000px) should scroll so 0.25 * 4000 - 250 = 750px.
    const nextScroll = computeZoomedScrollLeft(0, 1000, 1, 4, 250);
    expect(nextScroll).toBeCloseTo(750, 3);

    // Zooming back out to 1x resets scrollLeft to 0.
    expect(computeZoomedScrollLeft(750, 1000, 4, 1, 250)).toBe(0);
  });

  it('frames a selected song section with balanced horizontal padding', () => {
    // 10% wide section centered at 0.5 -> with 14% padding each side, paddedSpan = 0.128 -> zoom ~7.8125
    const target = computeSectionZoomTarget(0.45, 0.55, 1000);
    expect(target.zoom).toBeGreaterThan(7);
    expect(target.zoom).toBeLessThan(8.5);
    const window = computeViewportWindow(target.scrollLeft, 1000, target.zoom);
    expect(window.startRatio).toBeLessThan(0.45);
    expect(window.endRatio).toBeGreaterThan(0.55);
  });

  it('steps cleanly across zoom presets and chooses non-overlapping ruler intervals', () => {
    expect(stepTimelineZoom(1, 'in')).toBe(2);
    expect(stepTimelineZoom(4, 'in')).toBe(8);
    expect(stepTimelineZoom(16, 'in')).toBe(16);
    expect(stepTimelineZoom(8, 'out')).toBe(4);
    expect(stepTimelineZoom(1, 'out')).toBe(1);

    // Full 4-minute song in 1200px -> ~15s ticks; zoomed 16x (15s visible) -> 1s ticks
    expect(chooseRulerTickIntervalSec(240, 1200)).toBe(30);
    expect(chooseRulerTickIntervalSec(15, 1200)).toBe(1);
  });
});
