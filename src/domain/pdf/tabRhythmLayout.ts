import type { TabBar, TabColumn } from '../tabModel';

export interface RhythmEvent {
  readonly step: number;
  readonly sixteenths: number;
  readonly isDotted: boolean;
}

export interface RhythmBeamGroup {
  readonly events: readonly RhythmEvent[];
  readonly sixteenthSegments: readonly (readonly [number, number])[];
}

export interface MeasureRhythmLayout {
  readonly events: readonly RhythmEvent[];
  readonly beamGroups: readonly RhythmBeamGroup[];
  readonly isWholeRest: boolean;
}

export interface PalmMuteSpan {
  readonly startStep: number;
  readonly endStep: number;
}

export interface TieArcDescriptor {
  readonly stringIndex: number;
  readonly kind: 'intra' | 'incoming' | 'outgoing';
  readonly startStep: number;
  readonly endStep: number;
}

export interface ArticulationItem {
  readonly kind: 'bend' | 'vibrato' | 'hammer' | 'pull';
  readonly step: number;
  readonly endStep?: number;
}

export interface LaidOutBar {
  readonly bar: TabBar;
  readonly nextBarFirstCol?: TabColumn;
  readonly width: number;
  readonly showTimeSignature: boolean;
  readonly isLastBarOfTrack: boolean;
}

export interface LaidOutSystem {
  readonly systemIndex: number;
  readonly stringCount: number;
  readonly clefWidth: number;
  readonly bars: readonly LaidOutBar[];
  readonly hasSectionOrTempo: boolean;
  readonly hasArticulations: boolean;
  readonly hasPalmMute: boolean;
}

const MAX_BARS_PER_SYSTEM = 4;
const FIRST_CLEF_WIDTH = 34;
const CONTINUATION_CLEF_WIDTH = 20;
const TIME_SIG_EXTRA_WIDTH = 16;

function isDottedSixteenths(sixteenths: number): boolean {
  return (
    Math.abs(sixteenths - 3) < 0.25 ||
    Math.abs(sixteenths - 6) < 0.25 ||
    Math.abs(sixteenths - 12) < 0.25
  );
}

/** Computes stems, augmentation dots, primary/secondary beams, and rest state for one measure. */
export function computeMeasureRhythm(
  columns: readonly TabColumn[],
  stepsPerBar: number,
  beats = 4,
): MeasureRhythmLayout {
  const sixteenthsPerStep = (beats * 4) / Math.max(1, stepsPerBar);
  const events: RhythmEvent[] = [];

  for (let i = 0; i < columns.length; i++) {
    const col = columns[i]!;
    if (col.notes.length === 0) continue;
    const minDurSteps = col.notes.reduce((acc, note) => Math.min(acc, note.durationSteps ?? 1), Infinity);
    const sixteenths = Math.max(1, minDurSteps) * sixteenthsPerStep;
    events.push({ step: i, sixteenths, isDotted: isDottedSixteenths(sixteenths) });
  }

  if (events.length === 0) {
    return { events: [], beamGroups: [], isWholeRest: true };
  }

  const beatSteps = Math.max(1, stepsPerBar / Math.max(1, beats));
  const isPureEighthBar = events.every((e) => e.sixteenths >= 1.8 && e.sixteenths <= 2.5);
  const groupSpanSteps = isPureEighthBar && beats === 4 ? beatSteps * 2 : beatSteps;

  const rawGroups = partitionBeamGroups(events, groupSpanSteps);
  const beamGroups = rawGroups.map((group) => ({
    events: group,
    sixteenthSegments: computeSixteenthSegments(group),
  }));

  return { events, beamGroups, isWholeRest: false };
}

function partitionBeamGroups(
  events: readonly RhythmEvent[],
  groupSpanSteps: number,
): RhythmEvent[][] {
  const groups: RhythmEvent[][] = [];
  let current: RhythmEvent[] = [];
  let currentBucket = -1;

  for (const ev of events) {
    if (ev.sixteenths > 2.5) {
      if (current.length > 0) {
        groups.push(current);
        current = [];
      }
      currentBucket = -1;
      continue;
    }
    const bucket = Math.floor(ev.step / groupSpanSteps);
    if (current.length > 0 && bucket !== currentBucket) {
      groups.push(current);
      current = [];
    }
    currentBucket = bucket;
    current.push(ev);
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

function computeSixteenthSegments(group: readonly RhythmEvent[]): Array<[number, number]> {
  if (group.length < 2) return [];
  const segments: Array<[number, number]> = [];
  let segStart = -1;

  for (let i = 0; i < group.length; i++) {
    const is16th = group[i]!.sixteenths <= 1.25;
    if (is16th) {
      if (segStart < 0) segStart = i;
    } else if (segStart >= 0) {
      segments.push([segStart, i - 1]);
      segStart = -1;
    }
  }
  if (segStart >= 0) {
    segments.push([segStart, group.length - 1]);
  }
  return segments;
}

/** Computes contiguous palm-muted column spans inside a measure. */
export function computePalmMuteSpans(columns: readonly TabColumn[]): PalmMuteSpan[] {
  const spans: PalmMuteSpan[] = [];
  let spanStart = -1;
  let spanEnd = -1;

  for (let i = 0; i < columns.length; i++) {
    const col = columns[i]!;
    if (col.notes.length === 0) continue;
    const isMuted = Boolean(col.isPalmMuted || col.notes.some((n) => n.technique === 'pm'));
    if (isMuted) {
      if (spanStart < 0) spanStart = i;
      spanEnd = i;
    } else if (spanStart >= 0) {
      spans.push({ startStep: spanStart, endStep: spanEnd });
      spanStart = -1;
      spanEnd = -1;
    }
  }
  if (spanStart >= 0) spans.push({ startStep: spanStart, endStep: spanEnd });
  return spans;
}

/** Computes intra-bar and cross-barline tie arcs for sustained `(fret)` notes. */
export function computeTieArcs(
  bar: TabBar,
  nextBarFirstCol?: TabColumn,
  stringCount = 6,
): TieArcDescriptor[] {
  const arcs: TieArcDescriptor[] = [];
  for (let s = 0; s < stringCount; s++) {
    for (let i = 0; i < bar.columns.length; i++) {
      const note = bar.columns[i]!.notes.find((nt) => nt.stringIndex === s);
      if (!note) continue;

      if (i === 0 && note.tied) {
        arcs.push({ stringIndex: s, kind: 'incoming', startStep: 0, endStep: 0 });
      }

      const nextInBarIdx = findNextStepOnString(bar.columns, s, i + 1);
      if (nextInBarIdx >= 0) {
        const nextNote = bar.columns[nextInBarIdx]!.notes.find((nt) => nt.stringIndex === s);
        if (nextNote?.tied && nextNote.fret === note.fret) {
          arcs.push({ stringIndex: s, kind: 'intra', startStep: i, endStep: nextInBarIdx });
        }
      } else if (
        nextBarFirstCol?.notes.some((nt) => nt.stringIndex === s && nt.tied && nt.fret === note.fret)
      ) {
        arcs.push({ stringIndex: s, kind: 'outgoing', startStep: i, endStep: bar.columns.length - 1 });
      }
    }
  }
  return arcs;
}

function findNextStepOnString(columns: readonly TabColumn[], stringIndex: number, fromStep: number): number {
  for (let j = fromStep; j < columns.length; j++) {
    if (columns[j]!.notes.some((nt) => nt.stringIndex === stringIndex)) return j;
  }
  return -1;
}

/** Extracts above-staff articulations (bends, vibrato, hammer-on/pull-off slurs) for a measure. */
export function computeMeasureArticulations(bar: TabBar): ArticulationItem[] {
  const items: ArticulationItem[] = [];
  for (let i = 0; i < bar.columns.length; i++) {
    const col = bar.columns[i]!;
    if (col.notes.some((n) => n.technique === 'b')) {
      items.push({ kind: 'bend', step: i });
      continue;
    }
    if (col.notes.some((n) => n.technique === 'v')) {
      items.push({ kind: 'vibrato', step: i });
      continue;
    }
    const hpNote = col.notes.find((n) => n.technique === 'h' || n.technique === 'p');
    if (hpNote) {
      const nextStep = findNextStepOnString(bar.columns, hpNote.stringIndex, i + 1);
      items.push({
        kind: hpNote.technique === 'h' ? 'hammer' : 'pull',
        step: i,
        ...(nextStep >= 0 ? { endStep: nextStep } : {}),
      });
    }
  }
  return items;
}

function estimateBarMinWidth(bar: TabBar, showTimeSignature: boolean): number {
  const beats = bar.beats ?? 4;
  const activeCols = bar.columns.filter((c) => c.notes.length > 0).length;
  const base = Math.max(76, beats * 26, Math.min(bar.columns.length, 20) * 8.2, activeCols * 11 + 18);
  return base + (showTimeSignature ? TIME_SIG_EXTRA_WIDTH : 0);
}

/** Groups bars into balanced, full-width printable systems (up to 4 bars per system). */
export function groupBarsIntoSystems(
  bars: readonly TabBar[],
  contentWidth: number,
  stringCount = 6,
): LaidOutSystem[] {
  if (bars.length === 0) return [];
  const systems: LaidOutSystem[] = [];
  let cursor = 0;

  while (cursor < bars.length) {
    const sysIdx = systems.length;
    const clefWidth = sysIdx === 0 ? FIRST_CLEF_WIDTH : CONTINUATION_CLEF_WIDTH;
    const availableWidth = contentWidth - clefWidth;
    const chunk = selectSystemBars(bars, cursor, availableWidth);
    systems.push(buildLaidOutSystem(bars, chunk, sysIdx, stringCount, clefWidth, availableWidth));
    cursor += chunk.length;
  }

  return systems;
}

function selectSystemBars(
  bars: readonly TabBar[],
  startIndex: number,
  availableWidth: number,
): Array<{ barIndex: number; minWidth: number; showTimeSig: boolean }> {
  const chosen: Array<{ barIndex: number; minWidth: number; showTimeSig: boolean }> = [];
  let usedWidth = 0;

  for (let i = startIndex; i < bars.length && chosen.length < MAX_BARS_PER_SYSTEM; i++) {
    const bar = bars[i]!;
    const prevBeats = i > 0 ? (bars[i - 1]!.beats ?? 4) : (bar.beats ?? 4);
    const showTimeSig = i > 0 && (bar.beats ?? 4) !== prevBeats;
    const minWidth = estimateBarMinWidth(bar, showTimeSig);

    if (chosen.length >= 2 && usedWidth + minWidth > availableWidth) {
      break;
    }
    chosen.push({ barIndex: i, minWidth, showTimeSig });
    usedWidth += minWidth;
  }
  return chosen;
}

function buildLaidOutSystem(
  allBars: readonly TabBar[],
  chunk: readonly { barIndex: number; minWidth: number; showTimeSig: boolean }[],
  systemIndex: number,
  stringCount: number,
  clefWidth: number,
  availableWidth: number,
): LaidOutSystem {
  const totalMin = chunk.reduce((sum, item) => sum + item.minWidth, 0);
  const isShortFinal =
    chunk[chunk.length - 1]!.barIndex === allBars.length - 1 && chunk.length <= 2 && totalMin < availableWidth * 0.68;
  const targetWidth = isShortFinal ? Math.min(availableWidth, totalMin * 1.25) : availableWidth;

  const laidOutBars: LaidOutBar[] = chunk.map((item) => {
    const bar = allBars[item.barIndex]!;
    const width = (item.minWidth / Math.max(1, totalMin)) * targetWidth;
    return {
      bar,
      nextBarFirstCol: allBars[item.barIndex + 1]?.columns[0],
      width,
      showTimeSignature: item.showTimeSig,
      isLastBarOfTrack: item.barIndex === allBars.length - 1,
    };
  });

  const hasSectionOrTempo = laidOutBars.some((b) => Boolean(b.bar.section || b.bar.bpm));
  const hasArticulations = laidOutBars.some((b) => computeMeasureArticulations(b.bar).length > 0);
  const hasPalmMute = laidOutBars.some((b) => computePalmMuteSpans(b.bar.columns).length > 0);

  return {
    systemIndex,
    stringCount,
    clefWidth,
    bars: laidOutBars,
    hasSectionOrTempo,
    hasArticulations,
    hasPalmMute,
  };
}
