import type { TabBar } from './tabModel';

export interface BarValidationResult {
  readonly barIndex: number;
  readonly isValid: boolean;
  readonly usedFraction: number;
  readonly usedBeats: number;
  readonly capacityBeats: number;
  readonly badgeLabel: string | null;
  readonly message: string | null;
}

function formatBeatsCompact(beats: number): string {
  const rounded = Math.round(beats * 4) / 4;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Validates that note durations inside a measure do not sum to more than 1 full bar
 * or extend past the end of the measure.
 */
export function validateTabBar(bar: TabBar): BarValidationResult {
  const capacitySteps = Math.max(1, bar.stepsPerBar || bar.columns.length || 8);
  const capacityBeats = Math.max(1, bar.beats ?? 4);
  const stepsPerBeat = capacitySteps / capacityBeats;

  let totalDurSteps = 0;
  let maxEndStep = 0;
  let overflowingStep: number | null = null;

  for (let i = 0; i < bar.columns.length; i += 1) {
    const col = bar.columns[i]!;
    if (col.notes.length === 0) continue;

    let minDur = Infinity;
    for (let j = 0; j < col.notes.length; j += 1) {
      const d = Math.max(1, col.notes[j]!.durationSteps ?? 1);
      if (d < minDur) minDur = d;
    }
    const colDur = Number.isFinite(minDur) ? minDur : 1;
    totalDurSteps += colDur;

    const endStep = col.stepInBar + colDur;
    if (endStep > maxEndStep) maxEndStep = endStep;
    if (endStep > capacitySteps && overflowingStep === null) {
      overflowingStep = col.stepInBar + 1;
    }
  }

  const usedFraction = totalDurSteps / capacitySteps;
  const usedBeats = totalDurSteps / stepsPerBeat;
  const sumOverflow = totalDurSteps > capacitySteps;
  const barlineOverflow = maxEndStep > capacitySteps;

  if (!sumOverflow && !barlineOverflow) {
    return {
      barIndex: bar.index,
      isValid: true,
      usedFraction,
      usedBeats,
      capacityBeats,
      badgeLabel: null,
      message: null,
    };
  }

  const barNum = bar.barNumber ?? bar.index + 1;
  if (sumOverflow) {
    const usedText = formatBeatsCompact(usedBeats);
    return {
      barIndex: bar.index,
      isValid: false,
      usedFraction,
      usedBeats,
      capacityBeats,
      badgeLabel: `${usedText}/${capacityBeats}`,
      message: `Bar ${barNum} exceeds ${capacityBeats}/4 (${usedText}/${capacityBeats} beats — shorten note durations)`,
    };
  }

  return {
    barIndex: bar.index,
    isValid: false,
    usedFraction,
    usedBeats,
    capacityBeats,
    badgeLabel: `>${capacityBeats}/4`,
    message: `Bar ${barNum} note at step ${overflowingStep ?? 1} extends past the end of the ${capacityBeats}/4 measure`,
  };
}

/** Validates every measure in a tab sheet and returns a barIndex-indexed map plus invalid count. */
export function validateTabBars(bars: readonly TabBar[]): {
  readonly byIndex: readonly BarValidationResult[];
  readonly invalidBars: readonly BarValidationResult[];
} {
  const byIndex = bars.map((bar) => validateTabBar(bar));
  const invalidBars = byIndex.filter((res) => !res.isValid);
  return { byIndex, invalidBars };
}
