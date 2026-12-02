import type { TabBar, TabColumn, TabNote } from './tabModel';
import { computeBarColumnGeometry } from './tabSheetLayout';

export interface BendGraphic {
  readonly key: string;
  readonly curves: readonly string[];
  readonly tipX: number;
  readonly tipY: number;
  readonly arrowPath: string;
  readonly releaseCurve?: string;
  readonly releaseArrowPath?: string;
  readonly label: string;
  readonly labelY: number;
}

export interface HarmonicTagGraphic {
  readonly key: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
}

export interface LegatoGraphic {
  readonly key: string;
  readonly slurPath: string;
  readonly label: 'H' | 'P';
  readonly labelX: number;
  readonly labelY: number;
}

export interface VibratoGraphic {
  readonly key: string;
  readonly wavePath: string;
}

export interface SlideGraphic {
  readonly key: string;
  readonly kind: 'connect' | 'in' | 'out';
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface TieArcGraphic {
  readonly key: string;
  readonly path: string;
}

export interface BarArticulationGeometry {
  readonly bends: readonly BendGraphic[];
  readonly legatos: readonly LegatoGraphic[];
  readonly vibratos: readonly VibratoGraphic[];
  readonly slides: readonly SlideGraphic[];
  readonly ties: readonly TieArcGraphic[];
  readonly harmonics: readonly HarmonicTagGraphic[];
}

/** Formats a fret numeral with dead-note (`X`), natural harmonic (`<12>`), ghost (`(12)`), or tie (`(12)`) notation. */
export function formatNoteFretGlyph(note: TabNote): string {
  if (note.dead) return 'X';
  if (note.harmonic === 'natural') return `<${note.fret}>`;
  if (note.tied || note.ghost) return `(${note.fret})`;
  return String(note.fret);
}

/** Formats bend semitones into concise engraved guitar notation (`½`, `1`, `1½`, `2`). */
export function formatBendPitchLabel(bendSemitones?: number): string {
  const semi = bendSemitones && Number.isFinite(bendSemitones) && bendSemitones > 0 ? bendSemitones : 2;
  if (Math.abs(semi - 0.5) < 0.05) return '¼';
  if (Math.abs(semi - 1) < 0.05) return '½';
  if (Math.abs(semi - 1.5) < 0.05) return '¾';
  if (Math.abs(semi - 2) < 0.05) return '1';
  if (Math.abs(semi - 3) < 0.05) return '1½';
  if (Math.abs(semi - 4) < 0.05) return '2';
  const wholeSteps = semi / 2;
  return Number.isInteger(wholeSteps) ? String(wholeSteps) : wholeSteps.toFixed(1);
}

/** Returns true if a bar contains any above-staff articulation (bend, vibrato, H/P). */
export function barHasHeadroomArticulations(bar: TabBar): boolean {
  for (let i = 0; i < bar.columns.length; i += 1) {
    const notes = bar.columns[i]!.notes;
    for (let j = 0; j < notes.length; j += 1) {
      const tech = notes[j]!.technique;
      if (tech === 'b' || tech === 'v' || tech === 'h' || tech === 'p') {
        return true;
      }
    }
  }
  return false;
}

function estimateFretHalfWidth(note: TabNote, zoom: number): number {
  if (note.tied) return (note.fret >= 10 ? 9.5 : 7) * zoom;
  return (note.fret >= 10 ? 7.2 : 4.5) * zoom;
}

function findNextNoteOnString(
  columns: readonly TabColumn[],
  fromStep: number,
  stringIndex: number,
  nextBarFirstCol?: TabColumn,
): { step: number; note: TabNote; crossBar: boolean } | null {
  for (let s = fromStep + 1; s < columns.length; s += 1) {
    const match = columns[s]!.notes.find((n) => n.stringIndex === stringIndex);
    if (match) return { step: s, note: match, crossBar: false };
  }
  if (nextBarFirstCol) {
    const match = nextBarFirstCol.notes.find((n) => n.stringIndex === stringIndex);
    if (match) return { step: columns.length, note: match, crossBar: true };
  }
  return null;
}

function hasInterveningOtherStringNote(
  columns: readonly TabColumn[],
  fromStep: number,
  toStepExclusive: number,
  stringIndex: number,
): boolean {
  const limit = Math.min(columns.length, toStepExclusive);
  for (let s = fromStep + 1; s < limit; s += 1) {
    if (columns[s]!.notes.some((n) => n.stringIndex !== stringIndex)) {
      return true;
    }
  }
  return false;
}

function buildZigzagWavePath(xStart: number, xEnd: number, centerY: number, zoom: number): string {
  const toothW = 4.6 * zoom;
  const amp = 2.4 * zoom;
  const span = Math.max(toothW * 3, xEnd - xStart);
  const teeth = Math.max(4, Math.round(span / toothW));
  const dx = span / teeth;

  let path = `M ${xStart.toFixed(1)} ${centerY.toFixed(1)}`;
  for (let i = 0; i < teeth; i += 1) {
    const xPeak = xStart + (i + 0.5) * dx;
    const xNext = xStart + (i + 1) * dx;
    const yPeak = i % 2 === 0 ? centerY - amp : centerY + amp;
    path += ` L ${xPeak.toFixed(1)} ${yPeak.toFixed(1)} L ${xNext.toFixed(1)} ${centerY.toFixed(1)}`;
  }
  return path;
}

function buildTieArcPath(
  x1: number,
  x2: number,
  stringY: number,
  curveBelow: boolean,
  zoom: number,
): string {
  const span = Math.max(4, x2 - x1);
  const edgeOffset = 4.4 * zoom;
  const lift = Math.min(10.5 * zoom, Math.max(4.8 * zoom, span * 0.16));
  const yEdge = curveBelow ? stringY + edgeOffset : stringY - edgeOffset;
  const yCtrl = curveBelow ? yEdge + lift : yEdge - lift;
  const midX = (x1 + x2) / 2;
  return `M ${x1.toFixed(1)} ${yEdge.toFixed(1)} Q ${midX.toFixed(1)} ${yCtrl.toFixed(1)} ${x2.toFixed(1)} ${yEdge.toFixed(1)}`;
}

function buildCrossBarTiePath(
  x1: number,
  x2: number,
  stringY: number,
  curveBelow: boolean,
  side: 'in' | 'out',
  zoom: number,
): string {
  const edgeOffset = 4.4 * zoom;
  const barlineOffset = 7.4 * zoom;
  const yNote = curveBelow ? stringY + edgeOffset : stringY - edgeOffset;
  const yBarline = curveBelow ? stringY + barlineOffset : stringY - barlineOffset;
  const midX = (x1 + x2) / 2;
  const span = Math.max(6, x2 - x1);
  const arch = Math.min(5.5 * zoom, Math.max(2.2 * zoom, span * 0.08));
  const yCtrl = curveBelow
    ? Math.max(yNote, yBarline) + arch
    : Math.min(yNote, yBarline) - arch;

  const y1 = side === 'in' ? yBarline : yNote;
  const y2 = side === 'in' ? yNote : yBarline;
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${midX.toFixed(1)} ${yCtrl.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

/**
 * Computes exact 1:1 pixel-space SVG articulation & sustain tie descriptors anchored
 * to a measure's string coordinates and extending cleanly into the headroom band above string 0.
 */
export function computeBarArticulationGeometry(
  bar: TabBar,
  staffInnerWidthPx: number,
  rowHeightPx: number,
  zoom = 1,
  nextBarFirstCol?: TabColumn,
): BarArticulationGeometry {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const steps = Math.max(1, bar.columns.length);
  const colGeom = computeBarColumnGeometry(bar.columns, staffInnerWidthPx);
  const avgStepW = staffInnerWidthPx / steps;

  const colCenterX = (step: number) => colGeom.centers[step] ?? (step + 0.5) * avgStepW;
  const colWidthAt = (step: number) => colGeom.widths[step] ?? avgStepW;
  const stringCenterY = (stringIndex: number) => (stringIndex + 0.5) * rowHeightPx;

  const bends: BendGraphic[] = [];
  const legatos: LegatoGraphic[] = [];
  const vibratos: VibratoGraphic[] = [];
  const slides: SlideGraphic[] = [];
  const ties: TieArcGraphic[] = [];
  const harmonics: HarmonicTagGraphic[] = [];

  for (let step = 0; step < bar.columns.length; step += 1) {
    const col = bar.columns[step]!;
    if (col.notes.length === 0) continue;

    // 1. Bends (group simultaneous double-stop bends in the same column onto one arrowhead)
    const bendNotes = col.notes.filter((n) => n.technique === 'b');
    if (bendNotes.length > 0) {
      const widestHalf = Math.max(...bendNotes.map((n) => estimateFretHalfWidth(n, safeZoom)));
      const nextColHasNotes = step + 1 < bar.columns.length && bar.columns[step + 1]!.notes.length > 0;
      const nextColHasTied =
        nextColHasNotes &&
        bendNotes.some((bn) =>
          bar.columns[step + 1]!.notes.some((nn) => nn.stringIndex === bn.stringIndex && nn.tied),
        );
      // When the very next step is occupied (e.g. Run to the Hills 12/15 -> (12)/(15)),
      // either tighten the bend shaft into the inter-column gap or sweep past the tied ghost.
      const stepW = colWidthAt(step);
      const startX = colCenterX(step) + widestHalf + 1.2 * safeZoom;
      const sweepX = nextColHasTied
        ? Math.max(colCenterX(step + 1) - startX + 3 * safeZoom, 18 * safeZoom)
        : nextColHasNotes
          ? Math.max(5.5 * safeZoom, Math.min(stepW * 0.45, 9 * safeZoom))
          : Math.max(10 * safeZoom, Math.min(stepW * 0.82, 16 * safeZoom));
      const tipX = Math.min(staffInnerWidthPx - 5 * safeZoom, startX + sweepX);
      const tipY = -15.5 * safeZoom;
      const arrowBaseY = tipY + 6.5 * safeZoom;
      const arrowHalfW = 3.5 * safeZoom;

      const style = bendNotes[0]!.bendStyle ?? 'bend';
      const curves = bendNotes.map((n) => {
        const y0 = stringCenterY(n.stringIndex);
        if (style === 'pre-bend') {
          const preX = Math.max(3, colCenterX(step) - widestHalf - 2.5 * safeZoom);
          return `M ${preX.toFixed(1)} ${y0.toFixed(1)} L ${preX.toFixed(1)} ${(arrowBaseY - 1).toFixed(1)}`;
        }
        const ctrlY = y0 - (y0 - arrowBaseY) * 0.48;
        return `M ${startX.toFixed(1)} ${y0.toFixed(1)} C ${tipX.toFixed(1)} ${y0.toFixed(1)}, ${tipX.toFixed(1)} ${ctrlY.toFixed(1)}, ${tipX.toFixed(1)} ${(arrowBaseY - 1).toFixed(1)}`;
      });

      const effectiveTipX =
        style === 'pre-bend'
          ? Math.max(3, colCenterX(step) - widestHalf - 2.5 * safeZoom)
          : tipX;

      const arrowPath = `M ${effectiveTipX.toFixed(1)} ${tipY.toFixed(1)} L ${(effectiveTipX - arrowHalfW).toFixed(1)} ${arrowBaseY.toFixed(1)} L ${(effectiveTipX + arrowHalfW).toFixed(1)} ${arrowBaseY.toFixed(1)} Z`;

      let releaseCurve: string | undefined;
      let releaseArrowPath: string | undefined;
      if (style === 'bend-release' || style === 'pre-bend') {
        const relStartX = style === 'pre-bend' ? startX : effectiveTipX + 1.5 * safeZoom;
        const relStartY = style === 'pre-bend' ? tipY + 2 * safeZoom : tipY + 1.5 * safeZoom;
        const relEndX = Math.min(
          staffInnerWidthPx - 3.5 * safeZoom,
          relStartX + Math.max(10 * safeZoom, colWidthAt(step) * 0.72),
        );
        const relEndY = stringCenterY(bendNotes[0]!.stringIndex) - 2 * safeZoom;
        releaseCurve = `M ${relStartX.toFixed(1)} ${relStartY.toFixed(1)} C ${relEndX.toFixed(1)} ${relStartY.toFixed(1)}, ${relEndX.toFixed(1)} ${(relStartY + (relEndY - relStartY) * 0.5).toFixed(1)}, ${relEndX.toFixed(1)} ${(relEndY - 3 * safeZoom).toFixed(1)}`;
        releaseArrowPath = `M ${relEndX.toFixed(1)} ${(relEndY + 2.5 * safeZoom).toFixed(1)} L ${(relEndX - 3 * safeZoom).toFixed(1)} ${(relEndY - 3.2 * safeZoom).toFixed(1)} L ${(relEndX + 3 * safeZoom).toFixed(1)} ${(relEndY - 3.2 * safeZoom).toFixed(1)} Z`;
      }

      bends.push({
        key: `bend-${col.id}`,
        curves,
        tipX: effectiveTipX,
        tipY,
        arrowPath,
        releaseCurve,
        releaseArrowPath,
        label: formatBendPitchLabel(bendNotes[0]!.bendSemitones),
        labelY: tipY - 3 * safeZoom,
      });
    }

    // Pinch harmonic tag (`P.H.`) in headroom above note (lifted if H/P or vibrato occupies -8.5)
    if (col.notes.some((n) => n.harmonic === 'pinch')) {
      const hasHeadroomConflict =
        col.notes.some((n) => n.technique === 'h' || n.technique === 'p' || n.technique === 'v') ||
        (step > 0 &&
          bar.columns[step - 1]!.notes.some((n) => n.technique === 'h' || n.technique === 'p'));
      harmonics.push({
        key: `ph-${col.id}`,
        label: 'P.H.',
        x: Math.max(10 * safeZoom, Math.min(staffInnerWidthPx - 10 * safeZoom, colCenterX(step))),
        y: (hasHeadroomConflict ? -18 : -8.5) * safeZoom,
      });
    }

    // 2. Vibrato (bold sawtooth ribbon spanning note sustain in headroom)
    const vibNote = col.notes.find((n) => n.technique === 'v');
    if (vibNote) {
      const durSteps = Math.max(1, vibNote.durationSteps ?? 1);
      const prevColHasLegato =
        step > 0 &&
        bar.columns[step - 1]!.notes.some((n) => n.technique === 'h' || n.technique === 'p');
      const xStart = prevColHasLegato
        ? colCenterX(step) + 1.5 * safeZoom
        : Math.max(2, colCenterX(step) - colWidthAt(step) * 0.25);
      const lastDurStep = Math.min(steps - 1, step + durSteps - 1);
      const naturalEnd = colCenterX(lastDurStep) + colWidthAt(lastDurStep) * 0.42;
      const minEnd = xStart + 26 * safeZoom;
      const xEnd = Math.min(staffInnerWidthPx - 2, Math.max(naturalEnd, minEnd));
      const clampedStart = Math.max(2, Math.min(xStart, xEnd - 16 * safeZoom));
      vibratos.push({
        key: `vib-${col.id}`,
        wavePath: buildZigzagWavePath(clampedStart, xEnd, -11.5 * safeZoom, safeZoom),
      });
    }

    // 3. Legato (H / P) slur arcs + bold headroom label
    const legatoNotes = col.notes.filter((n) => n.technique === 'h' || n.technique === 'p');
    for (const note of legatoNotes) {
      const target = findNextNoteOnString(bar.columns, step, note.stringIndex, nextBarFirstCol);
      const x1 = colCenterX(step) + 1.5 * safeZoom;
      const x2 = target
        ? target.crossBar
          ? staffInnerWidthPx - 1
          : colCenterX(target.step) - 1.5 * safeZoom
        : Math.min(staffInnerWidthPx - 2, x1 + colWidthAt(step) * 0.85);
      const yBase = stringCenterY(note.stringIndex) - 5.2 * safeZoom;
      const midX = (x1 + x2) / 2;
      const lift = Math.min(9.5 * safeZoom, Math.max(5.5 * safeZoom, (x2 - x1) * 0.26));
      const slurPath = `M ${x1.toFixed(1)} ${yBase.toFixed(1)} Q ${midX.toFixed(1)} ${(yBase - lift).toFixed(1)} ${x2.toFixed(1)} ${yBase.toFixed(1)}`;

      legatos.push({
        key: `leg-${col.id}-s${note.stringIndex}`,
        slurPath,
        label: note.technique === 'h' ? 'H' : 'P',
        labelX: midX,
        labelY: -8.5 * safeZoom,
      });
    }

    // 4. Slides: distinguish connected legato slides (a/b), slide-ins (/4), and slide-outs (14\)
    const slideNotes = col.notes.filter((n) => n.technique === 's');
    for (const note of slideNotes) {
      const target = findNextNoteOnString(bar.columns, step, note.stringIndex, nextBarFirstCol);
      const durSteps = Math.max(1, note.durationSteps ?? 1);
      const yCenter = stringCenterY(note.stringIndex);
      const dy = 3.2 * safeZoom;

      const isConnectedSlide =
        target !== null &&
        target.note.fret !== note.fret &&
        !target.note.tied &&
        target.step <= step + durSteps + 1 &&
        !hasInterveningOtherStringNote(bar.columns, step, target.step, note.stringIndex);

      if (isConnectedSlide && target) {
        const startPad = (note.fret >= 10 || note.tied ? 5.8 : 3.8) * safeZoom;
        const endPad = (target.note.fret >= 10 || target.note.tied ? 5.8 : 3.8) * safeZoom;
        const rawX1 = colCenterX(step) + startPad;
        const rawX2 = target.crossBar
          ? staffInnerWidthPx - 1
          : colCenterX(target.step) - endPad;
        const midX = (rawX1 + rawX2) / 2;
        const halfSpan = Math.max(2.8 * safeZoom, (rawX2 - rawX1) / 2);
        const ascending = target.note.fret > note.fret;

        slides.push({
          key: `slide-${col.id}-s${note.stringIndex}`,
          kind: 'connect',
          x1: midX - halfSpan,
          y1: ascending ? yCenter + dy : yCenter - dy,
          x2: midX + halfSpan,
          y2: ascending ? yCenter - dy : yCenter + dy,
        });
      } else if (step + durSteps >= steps && step > 0) {
        // End-of-bar slide-out (e.g. 14\)
        const startX = colCenterX(step) + estimateFretHalfWidth(note, safeZoom) + 1.5 * safeZoom;
        const endX = Math.min(staffInnerWidthPx - 1.5, startX + 8.5 * safeZoom);
        slides.push({
          key: `slide-${col.id}-s${note.stringIndex}`,
          kind: 'out',
          x1: startX,
          y1: yCenter - dy * 0.7,
          x2: endX,
          y2: yCenter + dy,
        });
      } else {
        // Slide-in from below directly to the left of the fret (e.g. /4)
        const endX = colCenterX(step) - estimateFretHalfWidth(note, safeZoom) - 1.2 * safeZoom;
        const startX = Math.max(0.5, endX - 8.5 * safeZoom);
        slides.push({
          key: `slide-${col.id}-s${note.stringIndex}`,
          kind: 'in',
          x1: startX,
          y1: yCenter + dy,
          x2: endX,
          y2: yCenter - dy * 0.65,
        });
      }
    }

    // 5. Sustain / Tie arcs (incoming cross-barline, intra-bar, and outgoing cross-barline)
    const chordStrings = col.notes.map((n) => n.stringIndex);
    const maxChordStr = chordStrings.length > 1 ? Math.max(...chordStrings) : -1;

    for (const note of col.notes) {
      const stringY = stringCenterY(note.stringIndex);
      const halfW = estimateFretHalfWidth(note, safeZoom);
      const curveBelow = chordStrings.length > 1 && note.stringIndex === maxChordStr;

      // Incoming cross-barline tie into step 0
      if (step === 0 && note.tied) {
        const xEnd = Math.max(6.5 * safeZoom, colCenterX(0));
        ties.push({
          key: `tie-in-${col.id}-s${note.stringIndex}`,
          path: buildCrossBarTiePath(0, xEnd, stringY, curveBelow, 'in', safeZoom),
        });
      }

      // Check for intra-bar or cross-barline tie continuation on the same string
      const nextSameStr = findNextNoteOnString(bar.columns, step, note.stringIndex, nextBarFirstCol);
      if (nextSameStr && nextSameStr.note.tied && nextSameStr.note.fret === note.fret) {
        if (nextSameStr.crossBar) {
          const xStart = colCenterX(step) + halfW * 0.65;
          ties.push({
            key: `tie-out-${col.id}-s${note.stringIndex}`,
            path: buildCrossBarTiePath(xStart, staffInnerWidthPx, stringY, curveBelow, 'out', safeZoom),
          });
        } else {
          const isAdjacentStep = nextSameStr.step === step + 1;
          const xStart = isAdjacentStep
            ? colCenterX(step) + 1.5 * safeZoom
            : colCenterX(step) + halfW * 0.55;
          const nextHalfW = estimateFretHalfWidth(nextSameStr.note, safeZoom);
          const xEnd = isAdjacentStep
            ? Math.max(xStart + 6 * safeZoom, colCenterX(nextSameStr.step) - 1.5 * safeZoom)
            : Math.max(xStart + 5 * safeZoom, colCenterX(nextSameStr.step) - nextHalfW * 0.55);
          ties.push({
            key: `tie-mid-${col.id}-s${note.stringIndex}`,
            path: buildTieArcPath(xStart, xEnd, stringY, curveBelow, safeZoom),
          });
        }
      }
    }
  }

  return { bends, legatos, vibratos, slides, ties, harmonics };
}
