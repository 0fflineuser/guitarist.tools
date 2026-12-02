import type { TabBar } from './tabModel';

export const COMPACT_CLEF_WIDTH_PX = 36;
export const DEFAULT_SHEET_WIDTH_PX = 1040;

const COMPACT_BAR_PADDING_PX = 8;
const COMPACT_EIGHTH_STEP_PX = 17.5;
const COMPACT_DOUBLE_DIGIT_EIGHTH_STEP_PX = 19.5;
const COMPACT_SIXTEENTH_STEP_PX = 11.5;
const COMPACT_DOUBLE_DIGIT_SIXTEENTH_STEP_PX = 15;
const COMPACT_TIED_DOUBLE_DIGIT_SIXTEENTH_STEP_PX = 17.5;

export interface PackedTabSystem {
  readonly bars: readonly TabBar[];
  readonly barWidths: readonly number[];
  readonly startOffset: number;
  readonly hasArticulations: boolean;
  readonly gridTemplateColumns: string;
}

/**
 * Computes one uniform fixed pixel width shared by every measure in a tab sheet
 * so all barlines align vertically with zero gaps or uneven widths.
 */
export function computeUniformMeasureWidthPx(
  bars: readonly TabBar[],
  zoom = 1,
): number {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  if (bars.length === 0) {
    return Math.round(148 * safeZoom);
  }

  let maxSteps = 8;
  let hasSixteenthGrid = false;
  let hasWideFretOnSixteenth = false;
  let hasAdjacentTiedWideOnSixteenth = false;
  let hasWideFret = false;

  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i]!;
    const steps = Math.max(1, bar.columns.length || bar.stepsPerBar || 8);
    const beats = bar.beats ?? 4;
    if (steps > maxSteps) maxSteps = steps;
    const isSixteenthBar = steps > Math.max(8, beats * 2);
    if (isSixteenthBar) hasSixteenthGrid = true;

    for (let c = 0; c < bar.columns.length; c += 1) {
      const notes = bar.columns[c]!.notes;
      for (let n = 0; n < notes.length; n += 1) {
        const note = notes[n]!;
        if (note.fret >= 10 || note.tied) {
          hasWideFret = true;
          if (isSixteenthBar) {
            hasWideFretOnSixteenth = true;
            if (note.tied && note.fret >= 10) {
              const prevHasNote = c > 0 && bar.columns[c - 1]!.notes.length > 0;
              const nextHasNote = c + 1 < bar.columns.length && bar.columns[c + 1]!.notes.length > 0;
              if (prevHasNote || nextHasNote) {
                hasAdjacentTiedWideOnSixteenth = true;
              }
            }
          }
        }
      }
    }
  }

  let baseWidth: number;
  if (hasSixteenthGrid) {
    const stepPx = hasAdjacentTiedWideOnSixteenth
      ? COMPACT_TIED_DOUBLE_DIGIT_SIXTEENTH_STEP_PX
      : hasWideFretOnSixteenth
        ? COMPACT_DOUBLE_DIGIT_SIXTEENTH_STEP_PX
        : COMPACT_SIXTEENTH_STEP_PX;
    baseWidth = Math.round(Math.min(maxSteps, 16) * stepPx + COMPACT_BAR_PADDING_PX);
    if (maxSteps > 16) {
      baseWidth = Math.round(maxSteps * stepPx + COMPACT_BAR_PADDING_PX);
    }
  } else {
    const stepPx = hasWideFret
      ? COMPACT_DOUBLE_DIGIT_EIGHTH_STEP_PX
      : COMPACT_EIGHTH_STEP_PX;
    baseWidth = Math.round(maxSteps * stepPx + COMPACT_BAR_PADDING_PX);
  }

  return Math.max(132, Math.round(baseWidth * safeZoom));
}

function systemHasArticulations(bars: readonly TabBar[]): boolean {
  for (let i = 0; i < bars.length; i += 1) {
    const cols = bars[i]!.columns;
    for (let j = 0; j < cols.length; j += 1) {
      const notes = cols[j]!.notes;
      for (let k = 0; k < notes.length; k += 1) {
        const note = notes[k]!;
        const tech = note.technique;
        if (
          tech === 'b' ||
          tech === 'v' ||
          tech === 'h' ||
          tech === 'p' ||
          note.harmonic === 'pinch'
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Packs uniform fixed-size measures into aligned system lines that fit `containerWidthPx`.
 * Wider viewports add more measures per line without stretching any individual measure or note.
 */
export function packBarsIntoFixedSystems(
  bars: readonly TabBar[],
  containerWidthPx: number,
  zoom = 1,
): PackedTabSystem[] {
  if (bars.length === 0) return [];

  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const clefWidth = Math.round(COMPACT_CLEF_WIDTH_PX * safeZoom);
  const measureWidth = computeUniformMeasureWidthPx(bars, safeZoom);
  const availableWidth =
    Number.isFinite(containerWidthPx) && containerWidthPx > 0
      ? containerWidthPx
      : DEFAULT_SHEET_WIDTH_PX;
  const barsPerSystem = Math.max(1, Math.floor((availableWidth - clefWidth) / measureWidth));

  const systems: PackedTabSystem[] = [];
  for (let start = 0; start < bars.length; start += barsPerSystem) {
    const slice = bars.slice(start, start + barsPerSystem);
    const barWidths = slice.map(() => measureWidth);
    systems.push({
      bars: slice,
      barWidths,
      startOffset: start,
      hasArticulations: systemHasArticulations(slice),
      gridTemplateColumns: barWidths.map((w) => `${w}px`).join(' '),
    });
  }

  return systems;
}
