import type { TabBar } from '../tabModel';
import type { PdfColor, PdfPageCanvas } from './pdfWriter';
import {
  computeMeasureRhythm,
  computePalmMuteSpans,
  type MeasureRhythmLayout,
  type RhythmBeamGroup,
  type RhythmEvent,
} from './tabRhythmLayout';

export const RHYTHM_ROW_HEIGHT = 16;

const INK_DARK: PdfColor = [0.09, 0.09, 0.11];
const INK_MUTED: PdfColor = [0.36, 0.38, 0.43];

/** Draws rhythm stems, dots, beams, flags, whole-bar rests, and palm-mute rails beneath a measure. */
export function drawMeasureRhythmAndPalmMute(
  canvas: PdfPageCanvas,
  bar: TabBar,
  barX: number,
  barWidth: number,
  staffTopY: number,
  staffBottomY: number,
  stringSpacing: number,
  stepX: (step: number) => number,
  stepWidth: number,
): void {
  const rhythm = computeMeasureRhythm(bar.columns, bar.stepsPerBar, bar.beats);
  if (rhythm.isWholeRest) {
    canvas.drawRect(barX + barWidth / 2 - 4, staffTopY + stringSpacing * 2, 8, 3.2, {
      fill: INK_MUTED,
    });
    return;
  }

  drawRhythmStemsAndBeams(canvas, rhythm, staffBottomY, stepX, stepWidth);
  drawPalmMuteSpans(canvas, bar, staffBottomY, stepX);
}

function drawRhythmStemsAndBeams(
  canvas: PdfPageCanvas,
  rhythm: MeasureRhythmLayout,
  staffBottomY: number,
  stepX: (step: number) => number,
  stepWidth: number,
): void {
  const stemBottomY = staffBottomY + 13.5;
  for (const ev of rhythm.events) {
    if (ev.sixteenths >= 14) continue;
    const x = stepX(ev.step);
    const stemTopY = ev.sixteenths >= 7 ? staffBottomY + 7.5 : staffBottomY + 3.2;
    canvas.drawLine(x, stemTopY, x, stemBottomY, { width: 0.75, color: INK_DARK });
    if (ev.isDotted) {
      canvas.drawRect(x + 2.2, stemBottomY - 2.6, 1.5, 1.5, { fill: INK_DARK });
    }
  }

  for (const group of rhythm.beamGroups) {
    if (group.events.length >= 2) {
      drawBeamGroup(canvas, group, stemBottomY, stepX, stepWidth);
    } else {
      drawIsolatedFlag(canvas, group.events[0]!, stemBottomY, stepX);
    }
  }
}

function drawBeamGroup(
  canvas: PdfPageCanvas,
  group: RhythmBeamGroup,
  stemBottomY: number,
  stepX: (step: number) => number,
  stepWidth: number,
): void {
  const firstX = stepX(group.events[0]!.step);
  const lastX = stepX(group.events[group.events.length - 1]!.step);
  canvas.drawLine(firstX, stemBottomY, lastX, stemBottomY, { width: 2.1, color: INK_DARK });

  for (const [segStart, segEnd] of group.sixteenthSegments) {
    const sx1 = stepX(group.events[segStart]!.step);
    const sx2 = stepX(group.events[segEnd]!.step);
    const stubLen = Math.min(stepWidth * 0.45, 5.5);
    const [bx1, bx2] =
      segStart === segEnd
        ? segEnd === group.events.length - 1
          ? [sx2 - stubLen, sx2]
          : [sx1, sx1 + stubLen]
        : [sx1, sx2];
    canvas.drawLine(bx1, stemBottomY - 3.2, bx2, stemBottomY - 3.2, { width: 1.6, color: INK_DARK });
  }
}

function drawIsolatedFlag(
  canvas: PdfPageCanvas,
  event: RhythmEvent,
  stemBottomY: number,
  stepX: (step: number) => number,
): void {
  const x = stepX(event.step);
  canvas.drawQuadCurve(x, stemBottomY, x + 5.2, stemBottomY - 2.2, x + 3.8, stemBottomY - 6.8, {
    width: 1.1,
    color: INK_DARK,
  });
  if (event.sixteenths <= 1.25) {
    canvas.drawQuadCurve(x, stemBottomY - 3.2, x + 5.2, stemBottomY - 5.4, x + 3.8, stemBottomY - 9.4, {
      width: 1.0,
      color: INK_DARK,
    });
  }
}

function drawPalmMuteSpans(
  canvas: PdfPageCanvas,
  bar: TabBar,
  staffBottomY: number,
  stepX: (step: number) => number,
): void {
  const pmSpans = computePalmMuteSpans(bar.columns);
  const pmBaselineY = staffBottomY + RHYTHM_ROW_HEIGHT + 7;
  for (const span of pmSpans) {
    const startX = stepX(span.startStep);
    if (span.startStep === span.endStep) {
      canvas.drawText('P.M.', startX, pmBaselineY, {
        font: 'F3',
        size: 6.4,
        color: INK_MUTED,
        align: 'center',
      });
      continue;
    }
    const endX = stepX(span.endStep) + 3;
    canvas.drawText('P.M.', startX - 2, pmBaselineY, { font: 'F3', size: 6.4, color: INK_MUTED });
    const dashStartX = startX + 12.5;
    if (endX > dashStartX + 3) {
      canvas.drawLine(dashStartX, pmBaselineY - 2.2, endX, pmBaselineY - 2.2, {
        width: 0.65,
        color: INK_MUTED,
        dash: [2.2, 2.2],
      });
      canvas.drawLine(endX, pmBaselineY - 4.4, endX, pmBaselineY - 0.6, {
        width: 0.7,
        color: INK_MUTED,
      });
    }
  }
}
