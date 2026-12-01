import type { TabBar } from './tabModel';

export const COMPACT_CLEF_FIRST_WIDTH_PX = 44;
export const COMPACT_CLEF_REST_WIDTH_PX = 26;
export const DEFAULT_SHEET_WIDTH_PX = 1040;

const COMPACT_BAR_PADDING_PX = 10;
const COMPACT_EMPTY_BAR_WIDTH_PX = 96;
const COMPACT_SPARSE_BAR_WIDTH_PX = 116;
const COMPACT_EIGHTH_STEP_PX = 18;
const COMPACT_SIXTEENTH_STEP_PX = 14.5;
const COMPACT_DOUBLE_DIGIT_SIXTEENTH_STEP_PX = 16;

export interface PackedTabSystem {
  readonly bars: readonly TabBar[];
  readonly barWidths: readonly number[];
  readonly startOffset: number;
  readonly hasArticulations: boolean;
  readonly gridTemplateColumns: string;
}

/**
 * Computes a tight, fixed pixel width for one measure based strictly on its own step grid
 * and note density — never stretching to fill remaining horizontal space.
 */
export function computeCompactMeasureWidthPx(bar: TabBar, zoom = 1): number {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const steps = Math.max(1, bar.columns.length || bar.stepsPerBar || 8);
  const beats = bar.beats ?? 4;

  let activeColumns = 0;
  let hasWideFret = false;
  for (let i = 0; i < bar.columns.length; i += 1) {
    const col = bar.columns[i]!;
    if (col.notes.length === 0) continue;
    activeColumns += 1;
    for (let j = 0; j < col.notes.length; j += 1) {
      const note = col.notes[j]!;
      if (note.fret >= 10 || note.tied) {
        hasWideFret = true;
      }
    }
  }

  let baseWidth: number;
  if (activeColumns === 0) {
    baseWidth = Math.max(76, Math.round((COMPACT_EMPTY_BAR_WIDTH_PX * beats) / 4));
  } else if (activeColumns <= 2 && steps <= 8) {
    baseWidth = Math.max(88, Math.round((COMPACT_SPARSE_BAR_WIDTH_PX * beats) / 4));
  } else if (steps > Math.max(8, beats * 2)) {
    const stepPx = hasWideFret
      ? COMPACT_DOUBLE_DIGIT_SIXTEENTH_STEP_PX
      : COMPACT_SIXTEENTH_STEP_PX;
    baseWidth = Math.round(steps * stepPx + COMPACT_BAR_PADDING_PX);
  } else {
    const stepPx = hasWideFret ? COMPACT_EIGHTH_STEP_PX + 1.5 : COMPACT_EIGHTH_STEP_PX;
    baseWidth = Math.round(steps * stepPx + COMPACT_BAR_PADDING_PX);
  }

  // Reserve enough width when a bar has a printed section header (e.g. "Chorus", "Solo")
  if (bar.section && bar.section.trim().length > 0) {
    const labelMin = Math.min(180, 44 + bar.section.trim().length * 7);
    baseWidth = Math.max(baseWidth, labelMin);
  }

  return Math.max(72, Math.round(baseWidth * safeZoom));
}

function systemHasArticulations(bars: readonly TabBar[]): boolean {
  for (let i = 0; i < bars.length; i += 1) {
    const cols = bars[i]!.columns;
    for (let j = 0; j < cols.length; j += 1) {
      const notes = cols[j]!.notes;
      for (let k = 0; k < notes.length; k += 1) {
        const tech = notes[k]!.technique;
        if (tech === 'b' || tech === 'v' || tech === 'h' || tech === 'p') {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Greedily packs fixed-size measures left-to-right into system lines that fit `containerWidthPx`.
 * Wider viewports naturally fit more bars per line without stretching any individual bar or note.
 */
export function packBarsIntoFixedSystems(
  bars: readonly TabBar[],
  containerWidthPx: number,
  zoom = 1,
): PackedTabSystem[] {
  if (bars.length === 0) return [];

  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const clefFirst = Math.round(COMPACT_CLEF_FIRST_WIDTH_PX * safeZoom);
  const clefRest = Math.round(COMPACT_CLEF_REST_WIDTH_PX * safeZoom);
  const maxRowWidth = Math.max(
    clefFirst + 120,
    Number.isFinite(containerWidthPx) && containerWidthPx > 0
      ? containerWidthPx
      : DEFAULT_SHEET_WIDTH_PX,
  );

  const systems: PackedTabSystem[] = [];
  let currentBars: TabBar[] = [];
  let currentWidths: number[] = [];
  let currentStartOffset = 0;
  let usedWidth = clefFirst;

  const flush = () => {
    if (currentBars.length === 0) return;
    systems.push({
      bars: currentBars,
      barWidths: currentWidths,
      startOffset: currentStartOffset,
      hasArticulations: systemHasArticulations(currentBars),
      gridTemplateColumns: currentWidths.map((w) => `${w}px`).join(' '),
    });
  };

  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i]!;
    const barWidth = computeCompactMeasureWidthPx(bar, safeZoom);
    if (currentBars.length > 0 && usedWidth + barWidth > maxRowWidth) {
      flush();
      currentBars = [];
      currentWidths = [];
      currentStartOffset = i;
      usedWidth = clefRest;
    }
    currentBars.push(bar);
    currentWidths.push(barWidth);
    usedWidth += barWidth;
  }

  flush();
  return systems;
}
