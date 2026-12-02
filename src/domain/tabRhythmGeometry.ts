import type { TabColumn } from './tabModel';
import { computeBarColumnGeometry } from './tabSheetLayout';

export interface RhythmStem {
  readonly key: string;
  readonly x: number;
  readonly yTop: number;
  readonly yBottom: number;
  readonly isDotted: boolean;
}

export interface RhythmBeamLine {
  readonly key: string;
  readonly x1: number;
  readonly x2: number;
  readonly y: number;
  readonly thickness: number;
}

export interface RhythmFlag {
  readonly key: string;
  readonly path: string;
}

export interface RhythmTripletBracket {
  readonly key: string;
  readonly x1: number;
  readonly x2: number;
  readonly midX: number;
}

export interface BarRhythmGeometry {
  readonly stems: readonly RhythmStem[];
  readonly beams: readonly RhythmBeamLine[];
  readonly flags: readonly RhythmFlag[];
  readonly triplets: readonly RhythmTripletBracket[];
}

interface RhythmEvent {
  readonly step: number;
  readonly x: number;
  readonly durSteps: number;
  readonly sixteenths: number;
  readonly dotted: boolean;
  readonly tuplet?: 3;
}

function isDottedSixteenths(sixteenths: number): boolean {
  return (
    (sixteenths >= 2.75 && sixteenths <= 3.35) || // dotted 8th (3)
    (sixteenths >= 5.5 && sixteenths <= 6.5) || // dotted quarter (6)
    (sixteenths >= 11 && sixteenths <= 13) // dotted half (12)
  );
}

function isBeamable(sixteenths: number): boolean {
  return sixteenths <= 2.5;
}

/**
 * Computes 1:1 pixel-space stems, Guitar-Pro-style half-bar/beat beams, curved musical flags,
 * and dotted-note augmentation dots for one measure.
 */
export function computeBarRhythmGeometry(
  columns: readonly TabColumn[],
  stepsPerBar: number,
  beats: number,
  staffInnerWidthPx: number,
  zoom = 1,
): BarRhythmGeometry {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const n = Math.max(1, columns.length);
  const colGeom = computeBarColumnGeometry(columns, staffInnerWidthPx);
  const stepW = staffInnerWidthPx / n;
  const safeBeats = Math.max(1, beats || 4);
  const sixteenthsPerStep = (safeBeats * 4) / Math.max(1, stepsPerBar || n);
  const beatSteps = Math.max(1, (stepsPerBar || n) / safeBeats);

  const yBottom = 17.5 * safeZoom;
  const yFullTop = 2 * safeZoom;
  const yHalfTop = 8.5 * safeZoom;

  const events: RhythmEvent[] = [];
  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i]!;
    if (col.notes.length === 0) continue;
    const minDurSteps = col.notes.reduce(
      (acc, note) => Math.min(acc, note.durationSteps ?? 1),
      Infinity,
    );
    const durSteps = Math.max(1, minDurSteps);
    events.push({
      step: i,
      x: colGeom.centers[i] ?? (i + 0.5) * stepW,
      durSteps,
      sixteenths: durSteps * sixteenthsPerStep,
      dotted: col.notes.some((note) => Boolean(note.dotted)),
      tuplet: col.notes.some((note) => note.tuplet === 3) ? 3 : undefined,
    });
  }

  const stems: RhythmStem[] = [];
  for (const ev of events) {
    if (ev.sixteenths >= 14) continue; // Whole notes have no stem
    stems.push({
      key: `stem-${ev.step}`,
      x: ev.x,
      yTop: ev.sixteenths >= 7 ? yHalfTop : yFullTop,
      yBottom,
      isDotted: ev.dotted || isDottedSixteenths(ev.sixteenths),
    });
  }

  // Group beamable notes: 8th-note runs beam per half-bar in 4/4; 16th-note runs beam per beat.
  const beamGroups: RhythmEvent[][] = [];
  let curGroup: RhythmEvent[] = [];

  const flushGroup = () => {
    if (curGroup.length > 0) {
      beamGroups.push(curGroup);
      curGroup = [];
    }
  };

  for (const ev of events) {
    if (!isBeamable(ev.sixteenths)) {
      flushGroup();
      continue;
    }

    if (curGroup.length === 0) {
      curGroup.push(ev);
      continue;
    }

    const prev = curGroup[curGroup.length - 1]!;
    const hasRestGap = ev.step > prev.step + prev.durSteps + 0.01;
    const hasSixteenth = ev.sixteenths <= 1.25 || curGroup.some((g) => g.sixteenths <= 1.25);
    const spanSteps = !hasSixteenth && safeBeats === 4 ? beatSteps * 2 : beatSteps;
    const prevBucket = Math.floor(prev.step / spanSteps);
    const curBucket = Math.floor(ev.step / spanSteps);

    if (hasRestGap || curBucket !== prevBucket) {
      flushGroup();
    }
    curGroup.push(ev);
  }
  flushGroup();

  const beams: RhythmBeamLine[] = [];
  const flags: RhythmFlag[] = [];
  const primaryY = yBottom;
  const secondaryY = yBottom - 3.6 * safeZoom;
  const primaryThick = 2.4 * safeZoom;
  const secondaryThick = 1.9 * safeZoom;

  for (let gIdx = 0; gIdx < beamGroups.length; gIdx += 1) {
    const grp = beamGroups[gIdx]!;
    if (grp.length === 1) {
      const ev = grp[0]!;
      const x = ev.x;
      const dx1 = 4.2 * safeZoom;
      const dx2 = 6.2 * safeZoom;
      const dx3 = 4.0 * safeZoom;
      flags.push({
        key: `flag8-${gIdx}`,
        path: `M ${x.toFixed(1)} ${primaryY.toFixed(1)} C ${(x + dx1).toFixed(1)} ${(primaryY - 2 * safeZoom).toFixed(1)}, ${(x + dx2).toFixed(1)} ${(primaryY - 6 * safeZoom).toFixed(1)}, ${(x + dx3).toFixed(1)} ${(primaryY - 10.5 * safeZoom).toFixed(1)}`,
      });
      if (ev.sixteenths <= 1.25) {
        flags.push({
          key: `flag16-${gIdx}`,
          path: `M ${x.toFixed(1)} ${secondaryY.toFixed(1)} C ${(x + dx1).toFixed(1)} ${(secondaryY - 2 * safeZoom).toFixed(1)}, ${(x + dx2).toFixed(1)} ${(secondaryY - 5.5 * safeZoom).toFixed(1)}, ${(x + dx3).toFixed(1)} ${(secondaryY - 9.5 * safeZoom).toFixed(1)}`,
        });
      }
      continue;
    }

    beams.push({
      key: `beam8-${gIdx}`,
      x1: grp[0]!.x,
      x2: grp[grp.length - 1]!.x,
      y: primaryY,
      thickness: primaryThick,
    });

    // Secondary 16th beams & partial stubs
    for (let i = 0; i < grp.length; i += 1) {
      const ev = grp[i]!;
      if (ev.sixteenths > 1.25) continue;
      const next = grp[i + 1];
      const prev = grp[i - 1];
      if (next && next.sixteenths <= 1.25) {
        beams.push({
          key: `beam16-${gIdx}-${ev.step}`,
          x1: ev.x,
          x2: next.x,
          y: secondaryY,
          thickness: secondaryThick,
        });
      } else if (!prev || prev.sixteenths > 1.25) {
        const stubLen = Math.min(5.5 * safeZoom, stepW * 0.45);
        const dir = next ? 1 : -1;
        beams.push({
          key: `stub16-${gIdx}-${ev.step}`,
          x1: ev.x,
          x2: ev.x + dir * stubLen,
          y: secondaryY,
          thickness: secondaryThick,
        });
      }
    }
  }

  // Build triplet brackets (`└─ 3 ─┘`) across consecutive `tuplet: 3` events (up to 3 per bracket)
  const triplets: RhythmTripletBracket[] = [];
  let tripRun: RhythmEvent[] = [];
  const flushTriplet = () => {
    if (tripRun.length === 0) return;
    const x1 = tripRun[0]!.x - 2 * safeZoom;
    const x2 = tripRun[tripRun.length - 1]!.x + 2 * safeZoom;
    triplets.push({
      key: `trip-${tripRun[0]!.step}`,
      x1,
      x2: Math.max(x1 + 8 * safeZoom, x2),
      midX: (x1 + Math.max(x1 + 8 * safeZoom, x2)) / 2,
    });
    tripRun = [];
  };
  for (const ev of events) {
    if (ev.tuplet === 3) {
      tripRun.push(ev);
      if (tripRun.length === 3) flushTriplet();
    } else {
      flushTriplet();
    }
  }
  flushTriplet();

  return { stems, beams, flags, triplets };
}
