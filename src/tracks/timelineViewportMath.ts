export const TIMELINE_ZOOM_PRESETS = [1, 2, 4, 8, 16] as const;
export const MIN_TIMELINE_ZOOM = 1;
export const MAX_TIMELINE_ZOOM = 16;

export interface TimelineViewportWindow {
  /** Normalized [0, 1] song position at the left edge of the visible viewport. */
  readonly startRatio: number;
  /** Normalized [0, 1] song position at the right edge of the visible viewport. */
  readonly endRatio: number;
  /** Fraction of the total song visible in the viewport (`1 / zoom`). */
  readonly spanRatio: number;
}

export interface SectionZoomTarget {
  readonly zoom: number;
  readonly scrollLeft: number;
}

/** Clamps a timeline zoom factor to supported bounds [1, 16]. */
export function clampTimelineZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_TIMELINE_ZOOM;
  return Math.max(MIN_TIMELINE_ZOOM, Math.min(MAX_TIMELINE_ZOOM, zoom));
}

/** Computes the next higher or lower zoom factor along smooth studio increments. */
export function stepTimelineZoom(currentZoom: number, direction: 'in' | 'out'): number {
  const clamped = clampTimelineZoom(currentZoom);
  if (direction === 'in') {
    const nextPreset = TIMELINE_ZOOM_PRESETS.find((z) => z > clamped + 0.05);
    return nextPreset ?? MAX_TIMELINE_ZOOM;
  }
  for (let i = TIMELINE_ZOOM_PRESETS.length - 1; i >= 0; i--) {
    const candidate = TIMELINE_ZOOM_PRESETS[i]!;
    if (candidate < clamped - 0.05) return candidate;
  }
  return MIN_TIMELINE_ZOOM;
}

/**
 * Computes the normalized [startRatio, endRatio] window currently visible inside
 * a horizontally scrollable timeline container.
 */
export function computeViewportWindow(
  scrollLeft: number,
  viewportWidth: number,
  zoom: number,
): TimelineViewportWindow {
  const safeZoom = clampTimelineZoom(zoom);
  const spanRatio = 1 / safeZoom;
  if (viewportWidth <= 0 || safeZoom <= 1) {
    return { startRatio: 0, endRatio: 1, spanRatio: 1 };
  }
  const contentWidth = viewportWidth * safeZoom;
  const maxScroll = Math.max(0, contentWidth - viewportWidth);
  const clampedScroll = Math.max(0, Math.min(maxScroll, scrollLeft));
  const startRatio = contentWidth > 0 ? clampedScroll / contentWidth : 0;
  const endRatio = Math.min(1, startRatio + spanRatio);
  return { startRatio, endRatio, spanRatio };
}

/**
 * Computes the new `scrollLeft` after zooming so the song timestamp under
 * `anchorPx` (pixels from the left edge of the scroll viewport) remains stationary.
 */
export function computeZoomedScrollLeft(
  currentScrollLeft: number,
  viewportWidth: number,
  oldZoom: number,
  newZoom: number,
  anchorPx: number,
): number {
  const safeOldZoom = clampTimelineZoom(oldZoom);
  const safeNewZoom = clampTimelineZoom(newZoom);
  if (viewportWidth <= 0 || safeNewZoom <= 1) return 0;

  const clampedAnchor = Math.max(0, Math.min(viewportWidth, anchorPx));
  const oldContentWidth = viewportWidth * safeOldZoom;
  const anchorSongRatio =
    oldContentWidth > 0 ? (currentScrollLeft + clampedAnchor) / oldContentWidth : 0;
  const newContentWidth = viewportWidth * safeNewZoom;
  const maxScroll = Math.max(0, newContentWidth - viewportWidth);
  const targetScroll = anchorSongRatio * newContentWidth - clampedAnchor;
  return Math.max(0, Math.min(maxScroll, targetScroll));
}

/**
 * Computes zoom and horizontal scroll position needed to frame a selected song
 * section `[startRatio, endRatio]` cleanly in the viewport with padding.
 */
export function computeSectionZoomTarget(
  startRatio: number,
  endRatio: number,
  viewportWidth: number,
  paddingFraction = 0.14,
): SectionZoomTarget {
  const safeStart = Math.max(0, Math.min(1, Math.min(startRatio, endRatio)));
  const safeEnd = Math.max(0, Math.min(1, Math.max(startRatio, endRatio)));
  const sectionSpan = Math.max(0.01, safeEnd - safeStart);
  const paddedSpan = Math.min(1, sectionSpan * (1 + paddingFraction * 2));
  const zoom = clampTimelineZoom(1 / paddedSpan);
  if (viewportWidth <= 0 || zoom <= 1) {
    return { zoom: 1, scrollLeft: 0 };
  }
  const centerRatio = (safeStart + safeEnd) / 2;
  const contentWidth = viewportWidth * zoom;
  const maxScroll = Math.max(0, contentWidth - viewportWidth);
  const scrollLeft = Math.max(0, Math.min(maxScroll, centerRatio * contentWidth - viewportWidth / 2));
  return { zoom, scrollLeft };
}

const RULER_STEP_CANDIDATES_SEC = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300] as const;

/** Picks a human-readable time ruler tick interval so labels stay cleanly spaced at any zoom. */
export function chooseRulerTickIntervalSec(
  visibleDurationSec: number,
  viewportWidthPx: number,
  minLabelSpacingPx = 76,
): number {
  if (!Number.isFinite(visibleDurationSec) || visibleDurationSec <= 0 || viewportWidthPx <= 0) {
    return 15;
  }
  const maxTicks = Math.max(2, Math.floor(viewportWidthPx / minLabelSpacingPx));
  const minStep = visibleDurationSec / maxTicks;
  for (const step of RULER_STEP_CANDIDATES_SEC) {
    if (step >= minStep) return step;
  }
  return 300;
}
