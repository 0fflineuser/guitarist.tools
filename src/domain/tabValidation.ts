import type { TabBar, TabColumn, TabNote } from './tabModel';
import { createEmptyBar, reindexBars, type TabSelectionRange } from './tabBuilder';

export interface BarValidationResult {
  readonly barIndex: number;
  readonly isValid: boolean;
  readonly usedFraction: number;
  readonly usedBeats: number;
  readonly capacityBeats: number;
  readonly badgeLabel: string | null;
  readonly message: string | null;
}

export type TabScoreIssueSeverity = 'error' | 'warning';

export type TabScoreIssueCode =
  | 'bar-overfilled'
  | 'barline-overflow'
  | 'bar-underfilled'
  | 'note-overlap'
  | 'dangling-tie'
  | 'invalid-hammer-on'
  | 'invalid-pull-off'
  | 'dangling-legato'
  | 'unmatched-repeat'
  | 'invalid-volta'
  | 'invalid-roadmap'
  | 'impossible-fret-span'
  | 'fret-out-of-range'
  | 'track-bar-count-mismatch';

export interface TabScoreIssue {
  readonly id: string;
  readonly code: TabScoreIssueCode;
  readonly severity: TabScoreIssueSeverity;
  readonly barIndex: number;
  readonly stepInBar?: number;
  readonly stringIndex?: number;
  readonly message: string;
  readonly fixable: boolean;
  readonly fixLabel?: string;
}

export interface TabScoreValidationReport {
  readonly issues: readonly TabScoreIssue[];
  readonly errorCount: number;
  readonly warningCount: number;
  readonly fixableCount: number;
  readonly byBar: ReadonlyMap<number, readonly TabScoreIssue[]>;
}

function formatBeatsCompact(beats: number): string {
  const rounded = Math.round(beats * 4) / 4;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Validates that note durations inside a measure do not sum to more than 1 full bar
 * or extend past the end of the measure. Free-time measures bypass rhythmic overflow checks.
 */
export function validateTabBar(bar: TabBar): BarValidationResult {
  const capacitySteps = Math.max(1, bar.stepsPerBar || bar.columns.length || 8);
  const capacityBeats = Math.max(1, bar.beats ?? 4);
  const beatType = bar.beatType ?? 4;
  const stepsPerBeat = capacitySteps / capacityBeats;

  if (bar.freeTime) {
    return {
      barIndex: bar.index,
      isValid: true,
      usedFraction: 0,
      usedBeats: 0,
      capacityBeats,
      badgeLabel: null,
      message: null,
    };
  }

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
      message: `Bar ${barNum} exceeds ${capacityBeats}/${beatType} (${usedText}/${capacityBeats} beats — shorten note durations)`,
    };
  }

  return {
    barIndex: bar.index,
    isValid: false,
    usedFraction,
    usedBeats,
    capacityBeats,
    badgeLabel: `>${capacityBeats}/${beatType}`,
    message: `Bar ${barNum} note at step ${overflowingStep ?? 1} extends past the end of the ${capacityBeats}/${beatType} measure`,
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

/** Finds the immediately preceding note on `stringIndex` before `(barIndex, stepInBar)`. */
function findPreviousNoteOnString(
  bars: readonly TabBar[],
  barIndex: number,
  stepInBar: number,
  stringIndex: number,
): TabNote | null {
  for (let b = barIndex; b >= Math.max(0, barIndex - 1); b -= 1) {
    const bar = bars[b];
    if (!bar) continue;
    const startStep = b === barIndex ? stepInBar - 1 : bar.columns.length - 1;
    for (let s = startStep; s >= 0; s -= 1) {
      const col = bar.columns[s];
      if (!col) continue;
      const match = col.notes.find((n) => n.stringIndex === stringIndex);
      if (match) return match;
    }
  }
  return null;
}

/** Finds the immediately following note on `stringIndex` after `(barIndex, stepInBar)`. */
function findNextNoteOnString(
  bars: readonly TabBar[],
  barIndex: number,
  stepInBar: number,
  stringIndex: number,
): { barIndex: number; stepInBar: number; note: TabNote } | null {
  for (let b = barIndex; b <= Math.min(bars.length - 1, barIndex + 1); b += 1) {
    const bar = bars[b];
    if (!bar) continue;
    const startStep = b === barIndex ? stepInBar + 1 : 0;
    for (let s = startStep; s < bar.columns.length; s += 1) {
      const col = bar.columns[s];
      if (!col) continue;
      const match = col.notes.find((n) => n.stringIndex === stringIndex);
      if (match) return { barIndex: b, stepInBar: s, note: match };
    }
  }
  return null;
}

/**
 * Comprehensive Guitar Pro 8 score validation (`F4` — Check Score / Bar Durations):
 * validates rhythm capacity, overlaps, articulation integrity (ties, H/P), repeats,
 * volta brackets, roadmaps (Segno/Coda/D.S./D.C.), fret playability, and multi-track bar counts.
 */
export function validateTabScore(
  bars: readonly TabBar[],
  opts?: {
    readonly tracks?: readonly { readonly name: string; readonly bars: readonly TabBar[] }[];
    readonly checkPlayability?: boolean;
  },
): TabScoreValidationReport {
  const issues: TabScoreIssue[] = [];
  const checkPlayability = opts?.checkPlayability ?? true;

  let openRepeatBar: number | null = null;
  let seenVolta1 = false;
  const hasSegno = bars.some((b) => b.roadmap === 'segno');
  const hasCoda = bars.some((b) => b.roadmap === 'coda');

  for (let bIdx = 0; bIdx < bars.length; bIdx += 1) {
    const bar = bars[bIdx]!;
    const barNum = bar.barNumber ?? bIdx + 1;
    const capacitySteps = Math.max(1, bar.stepsPerBar || bar.columns.length || 8);
    const capacityBeats = Math.max(1, bar.beats ?? 4);
    const beatType = bar.beatType ?? 4;

    // 1. Rhythmic bar capacity check
    const basic = validateTabBar(bar);
    if (!basic.isValid && basic.message) {
      const isSumOverflow = basic.usedFraction > 1;
      issues.push({
        id: `bar-${bIdx}-${isSumOverflow ? 'overfilled' : 'overflow'}`,
        code: isSumOverflow ? 'bar-overfilled' : 'barline-overflow',
        severity: 'error',
        barIndex: bIdx,
        message: basic.message,
        fixable: true,
        fixLabel: 'Trim durations',
      });
    }

    // 2. Underfilled bar check (non-empty, non-anacrusis, non-free-time, non-final bar)
    const nonEmptyCols = bar.columns.filter((c) => c.notes.length > 0);
    if (
      !bar.freeTime &&
      !bar.anacrusis &&
      bIdx < bars.length - 1 &&
      nonEmptyCols.length > 0 &&
      basic.isValid
    ) {
      let maxCoveredEnd = 0;
      for (const col of nonEmptyCols) {
        const maxDur = Math.max(...col.notes.map((n) => Math.max(1, n.durationSteps ?? 1)));
        maxCoveredEnd = Math.max(maxCoveredEnd, col.stepInBar + maxDur);
      }
      if (maxCoveredEnd < capacitySteps && basic.usedFraction < 0.75) {
        issues.push({
          id: `bar-${bIdx}-underfilled`,
          code: 'bar-underfilled',
          severity: 'warning',
          barIndex: bIdx,
          message: `Bar ${barNum} is incomplete (${formatBeatsCompact(basic.usedBeats)}/${capacityBeats} beats in ${capacityBeats}/${beatType}) — mark as Pickup/Anacrusis or fill remaining beats`,
          fixable: false,
        });
      }
    }

    // 3. Per-column note overlaps, articulation integrity, fret range & chord span
    for (let sIdx = 0; sIdx < bar.columns.length; sIdx += 1) {
      const col = bar.columns[sIdx]!;
      if (col.notes.length === 0) continue;

      // Chord fret-span playability check
      if (checkPlayability && col.notes.length >= 2) {
        const fretted = col.notes.filter((n) => n.fret > 0 && !n.ghost && !n.dead);
        if (fretted.length >= 2) {
          const frets = fretted.map((n) => n.fret);
          const minFret = Math.min(...frets);
          const maxFret = Math.max(...frets);
          const span = maxFret - minFret;
          const maxAllowedSpan = minFret <= 7 ? 5 : 6;
          if (span > maxAllowedSpan) {
            issues.push({
              id: `bar-${bIdx}-s${sIdx}-span`,
              code: 'impossible-fret-span',
              severity: 'warning',
              barIndex: bIdx,
              stepInBar: sIdx,
              stringIndex: fretted[0]!.stringIndex,
              message: `Bar ${barNum}, step ${sIdx + 1}: ${span}-fret stretch (frets ${minFret}–${maxFret}) may be unplayable`,
              fixable: false,
            });
          } else {
            const uniqueFretsAboveBarre = new Set(frets.filter((f) => f > minFret));
            const countAtMinFret = frets.filter((f) => f === minFret).length;
            const fingersNeeded = (countAtMinFret >= 2 ? 1 : countAtMinFret) +
              frets.filter((f) => f > minFret).length;
            if (fingersNeeded > 4 && uniqueFretsAboveBarre.size >= 3) {
              issues.push({
                id: `bar-${bIdx}-s${sIdx}-fingers`,
                code: 'impossible-fret-span',
                severity: 'warning',
                barIndex: bIdx,
                stepInBar: sIdx,
                stringIndex: fretted[0]!.stringIndex,
                message: `Bar ${barNum}, step ${sIdx + 1}: chord requires ${fingersNeeded} left-hand fingers`,
                fixable: false,
              });
            }
          }
        }
      }

      for (const note of col.notes) {
        // Out-of-range fret check
        if (note.fret < 0 || note.fret > 24) {
          issues.push({
            id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-fret`,
            code: 'fret-out-of-range',
            severity: 'error',
            barIndex: bIdx,
            stepInBar: sIdx,
            stringIndex: note.stringIndex,
            message: `Bar ${barNum}, step ${sIdx + 1}: fret ${note.fret} is outside standard 0–24 fretboard range`,
            fixable: true,
            fixLabel: 'Clamp fret',
          });
        }

        // Same-string duration overlap check within the bar
        const nextInBar = findNextNoteOnString([bar], 0, sIdx, note.stringIndex);
        const dur = Math.max(1, note.durationSteps ?? 1);
        if (nextInBar && sIdx + dur > nextInBar.stepInBar) {
          issues.push({
            id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-overlap`,
            code: 'note-overlap',
            severity: 'warning',
            barIndex: bIdx,
            stepInBar: sIdx,
            stringIndex: note.stringIndex,
            message: `Bar ${barNum}, step ${sIdx + 1}: note on string ${note.stringIndex + 1} overlaps the next onset at step ${nextInBar.stepInBar + 1}`,
            fixable: true,
            fixLabel: 'Trim overlap',
          });
        }

        // Dangling tie check
        if (note.tied) {
          const prev = findPreviousNoteOnString(bars, bIdx, sIdx, note.stringIndex);
          if (!prev || prev.fret !== note.fret) {
            issues.push({
              id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-tie`,
              code: 'dangling-tie',
              severity: 'warning',
              barIndex: bIdx,
              stepInBar: sIdx,
              stringIndex: note.stringIndex,
              message: `Bar ${barNum}, step ${sIdx + 1}: tied fret ${note.fret} has no matching preceding note on string ${note.stringIndex + 1}`,
              fixable: true,
              fixLabel: 'Clear tie',
            });
          }
        }

        // Hammer-on / Pull-off directional check
        if (note.technique === 'h' || note.technique === 'p') {
          const next = findNextNoteOnString(bars, bIdx, sIdx, note.stringIndex);
          if (!next) {
            issues.push({
              id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-legato`,
              code: 'dangling-legato',
              severity: 'warning',
              barIndex: bIdx,
              stepInBar: sIdx,
              stringIndex: note.stringIndex,
              message: `Bar ${barNum}, step ${sIdx + 1}: ${note.technique === 'h' ? 'hammer-on' : 'pull-off'} has no target note on string ${note.stringIndex + 1}`,
              fixable: true,
              fixLabel: 'Clear H/P',
            });
          } else if (note.technique === 'h' && next.note.fret <= note.fret) {
            issues.push({
              id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-bad-h`,
              code: 'invalid-hammer-on',
              severity: 'warning',
              barIndex: bIdx,
              stepInBar: sIdx,
              stringIndex: note.stringIndex,
              message: `Bar ${barNum}, step ${sIdx + 1}: hammer-on from fret ${note.fret} to ${next.note.fret} should ascend${next.note.fret < note.fret ? ' (use Pull-Off)' : ''}`,
              fixable: true,
              fixLabel: next.note.fret < note.fret ? 'Flip to P' : 'Clear H',
            });
          } else if (note.technique === 'p' && next.note.fret >= note.fret) {
            issues.push({
              id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-bad-p`,
              code: 'invalid-pull-off',
              severity: 'warning',
              barIndex: bIdx,
              stepInBar: sIdx,
              stringIndex: note.stringIndex,
              message: `Bar ${barNum}, step ${sIdx + 1}: pull-off from fret ${note.fret} to ${next.note.fret} should descend${next.note.fret > note.fret ? ' (use Hammer-On)' : ''}`,
              fixable: true,
              fixLabel: next.note.fret > note.fret ? 'Flip to H' : 'Clear P',
            });
          }
        }
      }
    }

    // 4. Repeat pairing & volta ordering
    if (bar.repeatStart) {
      if (openRepeatBar !== null) {
        issues.push({
          id: `bar-${bIdx}-nested-repeat`,
          code: 'unmatched-repeat',
          severity: 'error',
          barIndex: bIdx,
          message: `Bar ${barNum}: nested repeat start while bar ${openRepeatBar + 1} repeat is still open`,
          fixable: false,
        });
      }
      openRepeatBar = bIdx;
      seenVolta1 = false;
    }
    if (bar.volta === 1) {
      seenVolta1 = true;
    } else if (bar.volta && bar.volta >= 2 && !seenVolta1) {
      issues.push({
        id: `bar-${bIdx}-volta`,
        code: 'invalid-volta',
        severity: 'error',
        barIndex: bIdx,
        message: `Bar ${barNum}: ${bar.volta}. ending has no preceding 1. ending`,
        fixable: false,
      });
    }
    if (bar.repeatEnd && bar.repeatEnd >= 2) {
      if (openRepeatBar !== null) {
        openRepeatBar = null;
      }
    }

    // 5. Musical roadmap integrity (Segno / Coda / D.S. / D.C.)
    if ((bar.roadmap === 'ds-al-coda' || bar.roadmap === 'ds-al-fine') && !hasSegno) {
      issues.push({
        id: `bar-${bIdx}-roadmap-segno`,
        code: 'invalid-roadmap',
        severity: 'error',
        barIndex: bIdx,
        message: `Bar ${barNum}: "${bar.roadmap.toUpperCase()}" requires a Segno (𝄋) marker earlier in the score`,
        fixable: false,
      });
    }
    if ((bar.roadmap === 'ds-al-coda' || bar.roadmap === 'dc-al-coda') && !hasCoda) {
      issues.push({
        id: `bar-${bIdx}-roadmap-coda`,
        code: 'invalid-roadmap',
        severity: 'error',
        barIndex: bIdx,
        message: `Bar ${barNum}: "${bar.roadmap.toUpperCase()}" requires a Coda (⊕) marker in the score`,
        fixable: false,
      });
    }
  }

  if (openRepeatBar !== null) {
    issues.push({
      id: `bar-${openRepeatBar}-unclosed-repeat`,
      code: 'unmatched-repeat',
      severity: 'error',
      barIndex: openRepeatBar,
      message: `Bar ${openRepeatBar + 1}: repeat start "|:" has no matching repeat end ":|"`,
      fixable: false,
    });
  }

  // 6. Multi-track bar count synchronization check
  if (opts?.tracks && opts.tracks.length > 1) {
    const expectedLen = bars.length;
    for (const track of opts.tracks) {
      if (track.bars.length !== expectedLen) {
        issues.push({
          id: `track-${track.name}-bar-count`,
          code: 'track-bar-count-mismatch',
          severity: 'warning',
          barIndex: Math.min(expectedLen - 1, Math.max(0, track.bars.length - 1)),
          message: `Track "${track.name}" has ${track.bars.length} bars (active track has ${expectedLen})`,
          fixable: false,
        });
      }
    }
  }

  const byBar = new Map<number, TabScoreIssue[]>();
  let errorCount = 0;
  let warningCount = 0;
  let fixableCount = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') errorCount += 1;
    else warningCount += 1;
    if (issue.fixable) fixableCount += 1;
    const list = byBar.get(issue.barIndex);
    if (list) list.push(issue);
    else byBar.set(issue.barIndex, [issue]);
  }

  return { issues, errorCount, warningCount, fixableCount, byBar };
}

/**
 * Trims overflowing and overlapping note durations inside a single bar (or all bars)
 * so every note fits cleanly before the next onset on the same string and before the barline.
 */
export function fixBarOverlapsAndOverflows(
  bars: readonly TabBar[],
  targetBarIndex?: number,
): TabBar[] {
  return bars.map((bar, bIdx) => {
    if (targetBarIndex !== undefined && bIdx !== targetBarIndex) return bar;
    const capacity = Math.max(1, bar.stepsPerBar || bar.columns.length);

    // Collect non-empty column indices to ensure column minimum durations don't exceed bar capacity
    const occupiedSteps: number[] = [];
    for (let s = 0; s < bar.columns.length; s += 1) {
      if ((bar.columns[s]?.notes.length ?? 0) > 0) occupiedSteps.push(s);
    }

    const nextColumns = bar.columns.map((col, sIdx) => {
      if (col.notes.length === 0) return col;
      const nextOccupiedIdx = occupiedSteps.find((idx) => idx > sIdx);
      const maxColDur = (nextOccupiedIdx !== undefined ? nextOccupiedIdx : capacity) - sIdx;

      const nextNotes = col.notes.map((note) => {
        const nextSameString = findNextNoteOnString([bar], 0, sIdx, note.stringIndex);
        const maxSameStringDur = (nextSameString ? nextSameString.stepInBar : capacity) - sIdx;
        const limit = Math.max(1, Math.min(maxSameStringDur, maxColDur));
        const curDur = Math.max(1, note.durationSteps ?? 1);
        return curDur > limit ? { ...note, durationSteps: limit } : note;
      });
      return { ...col, notes: nextNotes };
    });

    return { ...bar, columns: nextColumns };
  });
}

/**
 * Guitar Pro 8 "Complete/Reduce Bars with Rests":
 * trims rhythmic overflows/overlaps and normalizes every bar's column array to exact `stepsPerBar`.
 */
export function completeAndReduceBars(bars: readonly TabBar[]): TabBar[] {
  const trimmed = fixBarOverlapsAndOverflows(bars);
  return reindexBars(
    trimmed.map((bar, bIdx) => {
      const targetSteps = Math.max(4, bar.stepsPerBar || 16);
      const cols: TabColumn[] = Array.from({ length: targetSteps }, (_, s) => {
        const existing = bar.columns[s];
        if (existing) {
          return {
            ...existing,
            notes: existing.notes.map((n) => ({
              ...n,
              durationSteps: Math.max(1, Math.min(targetSteps - s, n.durationSteps ?? 1)),
            })),
          };
        }
        return {
          id: `b${bIdx}-s${s}`,
          barIndex: bIdx,
          stepInBar: s,
          notes: [],
          isPalmMuted: false,
        };
      });
      return { ...bar, stepsPerBar: targetSteps, columns: cols };
    }),
  );
}

/**
 * Guitar Pro 8 "Bar Arranger":
 * packs and reflows note events sequentially across barlines according to each bar's capacity,
 * creating extra bars if needed and trimming empty trailing overflow.
 */
export function arrangeBarsToTimeSignature(
  bars: readonly TabBar[],
  range?: TabSelectionRange | null,
): TabBar[] {
  if (bars.length === 0) return [];
  const startBar = range ? Math.max(0, range.startBar) : 0;
  const endBar = range ? Math.min(bars.length - 1, range.endBar) : bars.length - 1;
  const refBar = bars[startBar]!;
  const targetSteps = Math.max(4, refBar.stepsPerBar || 16);
  const targetBeats = refBar.beats ?? 4;

  // Flatten all note columns in [startBar..endBar] into sequential events with their durations
  const events: { col: TabColumn; durSteps: number }[] = [];
  for (let b = startBar; b <= endBar; b += 1) {
    const bar = bars[b]!;
    const scale = targetSteps / Math.max(1, bar.stepsPerBar || targetSteps);
    for (const col of bar.columns) {
      if (col.notes.length === 0) continue;
      const minDur = Math.min(...col.notes.map((n) => Math.max(1, n.durationSteps ?? 1)));
      const scaledDur = Math.max(1, Math.round(minDur * scale));
      events.push({
        col: {
          ...col,
          notes: col.notes.map((n) => ({
            ...n,
            durationSteps: Math.max(1, Math.round((n.durationSteps ?? 1) * scale)),
          })),
        },
        durSteps: scaledDur,
      });
    }
  }

  if (events.length === 0) return [...bars];

  const arranged: TabBar[] = [];
  let cursorBar = createEmptyBar(0, targetBeats, targetSteps, {
    section: refBar.section,
    bpm: refBar.bpm,
  });
  if (refBar.beatType) cursorBar.beatType = refBar.beatType;
  let cursorStep = 0;

  for (const ev of events) {
    const stepDur = Math.min(targetSteps, ev.durSteps);
    if (cursorStep + stepDur > targetSteps && cursorStep > 0) {
      arranged.push(cursorBar);
      cursorBar = createEmptyBar(arranged.length, targetBeats, targetSteps);
      if (refBar.beatType) cursorBar.beatType = refBar.beatType;
      cursorStep = 0;
    }
    const clampedDur = Math.min(targetSteps - cursorStep, stepDur);
    cursorBar.columns[cursorStep] = {
      ...ev.col,
      id: `b${arranged.length}-s${cursorStep}`,
      barIndex: arranged.length,
      stepInBar: cursorStep,
      notes: ev.col.notes.map((n) => ({
        ...n,
        durationSteps: Math.min(targetSteps - cursorStep, n.durationSteps ?? clampedDur),
      })),
    };
    cursorStep += clampedDur;
    if (cursorStep >= targetSteps) {
      arranged.push(cursorBar);
      cursorBar = createEmptyBar(arranged.length, targetBeats, targetSteps);
      if (refBar.beatType) cursorBar.beatType = refBar.beatType;
      cursorStep = 0;
    }
  }
  if (cursorStep > 0 || arranged.length === 0) {
    arranged.push(cursorBar);
  }

  const next = [...bars.slice(0, startBar), ...arranged, ...bars.slice(endBar + 1)];
  return reindexBars(next);
}

/** Auto-fixes inverted hammer-ons/pull-offs, dangling ties/legato, and out-of-range frets. */
export function autoFixArticulations(bars: readonly TabBar[]): TabBar[] {
  return bars.map((bar, bIdx) => ({
    ...bar,
    columns: bar.columns.map((col, sIdx) => {
      if (col.notes.length === 0) return col;
      const nextNotes = col.notes.map((note) => {
        let updated = note;
        if (updated.fret < 0 || updated.fret > 24) {
          updated = { ...updated, fret: Math.max(0, Math.min(24, Math.round(updated.fret))) };
        }
        if (updated.tied) {
          const prev = findPreviousNoteOnString(bars, bIdx, sIdx, updated.stringIndex);
          if (!prev || prev.fret !== updated.fret) {
            updated = { ...updated, tied: undefined };
          }
        }
        if (updated.technique === 'h' || updated.technique === 'p') {
          const next = findNextNoteOnString(bars, bIdx, sIdx, updated.stringIndex);
          if (!next || next.note.fret === updated.fret) {
            updated = { ...updated, technique: undefined };
          } else if (updated.technique === 'h' && next.note.fret < updated.fret) {
            updated = { ...updated, technique: 'p' };
          } else if (updated.technique === 'p' && next.note.fret > updated.fret) {
            updated = { ...updated, technique: 'h' };
          }
        }
        return updated;
      });
      return {
        ...col,
        notes: nextNotes,
        isPalmMuted: nextNotes.some((n) => n.technique === 'pm'),
      };
    }),
  }));
}

/** Applies the safe deterministic repair for a single `TabScoreIssue`. */
export function fixSingleIssue(bars: readonly TabBar[], issue: TabScoreIssue): TabBar[] {
  switch (issue.code) {
    case 'bar-overfilled':
    case 'barline-overflow':
    case 'note-overlap':
      return fixBarOverlapsAndOverflows(bars, issue.barIndex);
    case 'dangling-tie':
    case 'invalid-hammer-on':
    case 'invalid-pull-off':
    case 'dangling-legato':
    case 'fret-out-of-range':
      return bars.map((bar, bIdx) => {
        if (bIdx !== issue.barIndex) return bar;
        return {
          ...bar,
          columns: bar.columns.map((col, sIdx) => {
            if (issue.stepInBar !== undefined && sIdx !== issue.stepInBar) return col;
            const nextNotes = col.notes.map((note) => {
              if (issue.stringIndex !== undefined && note.stringIndex !== issue.stringIndex) {
                return note;
              }
              if (issue.code === 'fret-out-of-range') {
                return { ...note, fret: Math.max(0, Math.min(24, Math.round(note.fret))) };
              }
              if (issue.code === 'dangling-tie') {
                return { ...note, tied: undefined };
              }
              if (issue.code === 'dangling-legato') {
                return { ...note, technique: undefined };
              }
              const next = findNextNoteOnString(bars, bIdx, sIdx, note.stringIndex);
              if (issue.code === 'invalid-hammer-on') {
                const nextTech: TabNote['technique'] = next && next.note.fret < note.fret ? 'p' : undefined;
                return { ...note, technique: nextTech };
              }
              if (issue.code === 'invalid-pull-off') {
                const nextTech: TabNote['technique'] = next && next.note.fret > note.fret ? 'h' : undefined;
                return { ...note, technique: nextTech };
              }
              return note;
            });
            return { ...col, notes: nextNotes };
          }),
        };
      });
    default:
      return [...bars];
  }
}

/** Applies all safe deterministic repairs (duration trims + articulation/tie/fret fixes) in one pass. */
export function fixAllSafeIssues(bars: readonly TabBar[]): TabBar[] {
  return autoFixArticulations(completeAndReduceBars(bars));
}
