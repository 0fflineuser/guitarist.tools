import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TabBar, TabColumn } from '../../domain/tabModel';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  formatTuningSummary,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import {
  normalizeLoopRange,
  type TabLoopRange,
  type TabPos,
} from '../../audio/guitarSynth';
import styles from './TabPlayer.module.css';

const LOOP_DRAG_THRESHOLD_PX = 6;
const FIXED_CLEF_WIDTH_PX = 52;
const FIXED_PX_PER_BEAT = 44;
const FIXED_MIN_MEASURE_PX = 172;
const FIXED_PX_PER_STEP = 14;
const DEFAULT_CONTAINER_WIDTH_PX = 960;

/** Exact fixed measure width in px — never stretches responsively to fill leftover space. */
function getFixedMeasureWidthPx(bar: TabBar, zoom = 1): number {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const beats = bar.beats ?? 4;
  const base = Math.max(
    FIXED_MIN_MEASURE_PX,
    Math.round(beats * FIXED_PX_PER_BEAT),
    bar.columns.length * FIXED_PX_PER_STEP,
  );
  return Math.round(base * safeZoom);
}

interface TabSheetViewProps {
  bars: readonly TabBar[];
  bpm: number;
  tuning?: GuitarTuningConfig;
  activeCursor: { bar: number; step: number } | null;
  matchMap: Record<string, 'hit' | 'miss'>;
  loopEnabled: boolean;
  loopRange: TabLoopRange | null;
  isPlaying: boolean;
  /** Optional scale factor (e.g. 0.75–1.8) for crisp non-stretching tab zooming. */
  zoom?: number;
  /** Optional first bar offset when rendering a 2-line slice of a longer song. */
  showTopMeta?: boolean;
  /** Controls auto-scrolling when active system changes (defaults to 'nearest'). */
  autoScrollMode?: 'nearest' | 'container-top' | 'none';
  onLoopRangeChange: (next: TabLoopRange) => void;
  onJumpToPos: (pos: TabPos) => void;
}

interface CachedMeasureBox {
  barIndex: number;
  stepsPerBar: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Pure O(N) numeric hit-test against cached measure boxes (zero DOM layout reads during drag). */
function resolvePosFromBoxes(
  boxes: readonly CachedMeasureBox[],
  docX: number,
  docY: number,
): TabPos | null {
  if (boxes.length === 0) return null;

  let bestBox: CachedMeasureBox | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    if (docY >= b.top - 18 && docY <= b.bottom + 18 && docX >= b.left && docX <= b.right) {
      bestBox = b;
      break;
    }
    const dy = docY < b.top ? b.top - docY : docY > b.bottom ? docY - b.bottom : 0;
    const dx = docX < b.left ? b.left - docX : docX > b.right ? docX - b.right : 0;
    const dist = dy * 4 + dx; // Prioritize matching the current system row vertically
    if (dist < bestDist) {
      bestDist = dist;
      bestBox = b;
    }
  }

  if (!bestBox) return null;
  const width = Math.max(1, bestBox.right - bestBox.left);
  const ratio = Math.max(0, Math.min(0.9999, (docX - bestBox.left) / width));
  const step = Math.floor(ratio * bestBox.stepsPerBar);
  return { bar: bestBox.barIndex, step };
}

/** Computes the inclusive [startStep, endStep] slice of a bar inside a loop range, or [-1, -1]. */
function getBarLoopSlice(
  barIndex: number,
  stepsPerBar: number,
  loop: TabLoopRange | null,
): [number, number] {
  if (!loop || barIndex < loop.startBar || barIndex > loop.endBar) return [-1, -1];
  const s = barIndex === loop.startBar ? loop.startStep : 0;
  const e = barIndex === loop.endBar ? loop.endStep : stepsPerBar - 1;
  return [s, e];
}

/**
 * Renders duration-accurate beamed 16th/8th/quarter/half/whole rhythm stems & flags
 * below each measure (Guitar Pro / Ultimate Guitar engraved style).
 */
const MeasureRhythmSvg = memo(function MeasureRhythmSvg({
  columns,
  stepsPerBar,
  beats = 4,
}: {
  columns: readonly TabColumn[];
  stepsPerBar: number;
  beats?: number;
}) {
  const n = Math.max(1, columns.length);
  const viewW = n * 24;
  const viewH = 22;
  const sixteenthsPerStep = (beats * 4) / Math.max(1, stepsPerBar);
  const beatSteps = Math.max(1, stepsPerBar / Math.max(1, beats));

  // Build normalized note events with duration in 16th-note units (1=16th, 2=8th, 4=quarter, 8=half, 16=whole)
  const events: Array<{ step: number; sixteenths: number }> = [];
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i]!;
    if (col.notes.length === 0) continue;
    const minDurSteps = col.notes.reduce(
      (acc, note) => Math.min(acc, note.durationSteps ?? 1),
      Infinity,
    );
    events.push({ step: i, sixteenths: Math.max(1, minDurSteps) * sixteenthsPerStep });
  }

  // Group beamable notes (8ths & 16ths: sixteenths <= 2.5) by beat (or half-bar for pure 8th-note bars)
  const isPureEighthBar = events.every((e) => e.sixteenths >= 1.8 && e.sixteenths <= 2.5);
  const groupSpanSteps = isPureEighthBar && beats === 4 ? beatSteps * 2 : beatSteps;
  const beamGroups: Array<Array<{ step: number; sixteenths: number }>> = [];
  let curGroup: Array<{ step: number; sixteenths: number }> = [];
  let curBucket = -1;

  for (const ev of events) {
    if (ev.sixteenths > 2.5) {
      if (curGroup.length > 0) {
        beamGroups.push(curGroup);
        curGroup = [];
      }
      curBucket = -1;
      continue;
    }
    const bucket = Math.floor(ev.step / groupSpanSteps);
    if (curGroup.length > 0 && bucket !== curBucket) {
      beamGroups.push(curGroup);
      curGroup = [];
    }
    curBucket = bucket;
    curGroup.push(ev);
  }
  if (curGroup.length > 0) beamGroups.push(curGroup);

  return (
    <svg
      className={styles.rhythmSvg}
      viewBox={`0 0 ${viewW} ${viewH}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {events.map((ev) => {
        // Whole notes (>= 14 sixteenths) have no stem
        if (ev.sixteenths >= 14) return null;
        const x = ev.step * 24 + 12;
        // Half notes (>= 7 sixteenths) get a classic shorter stem
        const yTop = ev.sixteenths >= 7 ? 8 : 2;
        return (
          <line
            key={ev.step}
            x1={x}
            y1={yTop}
            x2={x}
            y2={18}
            stroke="currentColor"
            strokeWidth={1.35}
          />
        );
      })}

      {beamGroups.map((group, gIdx) => {
        if (group.length >= 2) {
          const x1 = group[0]!.step * 24 + 12;
          const x2 = group[group.length - 1]!.step * 24 + 12;

          // Compute exact secondary 16th-beam segments ONLY across consecutive 16th notes
          const sixteenthSegments: Array<[number, number]> = [];
          let segStart = -1;
          for (let i = 0; i < group.length; i++) {
            const is16th = group[i]!.sixteenths <= 1.25;
            if (is16th) {
              if (segStart < 0) segStart = i;
            } else if (segStart >= 0) {
              const sx1 = group[segStart]!.step * 24 + 12;
              const sx2 =
                i - 1 > segStart
                  ? group[i - 1]!.step * 24 + 12
                  : sx1 + 10; // partial 16th beam stub
              sixteenthSegments.push([sx1, sx2]);
              segStart = -1;
            }
          }
          if (segStart >= 0) {
            const lastIdx = group.length - 1;
            const sx2 = group[lastIdx]!.step * 24 + 12;
            const sx1 = lastIdx > segStart ? group[segStart]!.step * 24 + 12 : sx2 - 10;
            sixteenthSegments.push([sx1, sx2]);
          }

          return (
            <g key={gIdx}>
              <line x1={x1} y1={18} x2={x2} y2={18} stroke="currentColor" strokeWidth={2.6} />
              {sixteenthSegments.map(([sx1, sx2], sIdx) => (
                <line
                  key={sIdx}
                  x1={sx1}
                  y1={14}
                  x2={sx2}
                  y2={14}
                  stroke="currentColor"
                  strokeWidth={2.0}
                />
              ))}
            </g>
          );
        }

        // Single isolated eighth or sixteenth flag
        const single = group[0]!;
        const x = single.step * 24 + 12;
        return (
          <g key={gIdx}>
            <path
              d={`M ${x} 18 Q ${x + 7} 15 ${x + 5} 9`}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
            />
            {single.sixteenths <= 1.25 && (
              <path
                d={`M ${x} 14 Q ${x + 7} 11 ${x + 5} 5`}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.4}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
});

/** Renders crisp curved bend arrows, vibrato waves, and H/P slurs directly above a measure. */
const MeasureArticulationRow = memo(function MeasureArticulationRow({
  columns,
}: {
  columns: readonly TabColumn[];
}) {
  const hasAny = columns.some((c) =>
    c.notes.some((n) => n.technique === 'b' || n.technique === 'v' || n.technique === 'h' || n.technique === 'p'),
  );
  if (!hasAny) return null;

  return (
    <div
      className={styles.articulationTrack}
      style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
      aria-hidden="true"
    >
      {columns.map((col) => {
        const bend = col.notes.some((n) => n.technique === 'b');
        const vib = col.notes.some((n) => n.technique === 'v');
        const hp = col.notes.find((n) => n.technique === 'h' || n.technique === 'p')?.technique;
        return (
          <div key={col.id} className={styles.articulationCell}>
            {bend && (
              <svg className={styles.bendSvg} viewBox="0 -4 22 28">
                <path d="M 4 23 Q 15 22 15 7" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <path d="M 12 10 L 15 5 L 18 10" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <text x="15" y="3" textAnchor="middle" fontSize="6.5" fill="currentColor">
                  1
                </text>
              </svg>
            )}
            {!bend && vib && (
              <svg className={styles.vibSvg} viewBox="0 0 28 8" preserveAspectRatio="none">
                <path
                  d="M 1 5 L 4 2 L 7 6 L 10 2 L 13 6 L 16 2 L 19 6 L 22 2 L 25 6 L 27 4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.35"
                />
              </svg>
            )}
            {!bend && !vib && hp && <span className={styles.techBadge}>{hp.toUpperCase()}</span>}
          </div>
        );
      })}
    </div>
  );
});

/** Draws authentic curved Guitar Pro tie arcs for intra-bar and cross-barline sustained notes `(7)`. */
const MeasureTieArcsSvg = memo(function MeasureTieArcsSvg({
  bar,
  nextBarFirstCol,
  stringCount,
}: {
  bar: TabBar;
  nextBarFirstCol?: TabColumn;
  stringCount: number;
}) {
  const n = Math.max(1, bar.columns.length);
  const viewW = n * 24;
  const viewH = stringCount * 20;
  const paths: string[] = [];

  for (let s = 0; s < stringCount; s++) {
    const y = s * 20 + 6;
    for (let i = 0; i < bar.columns.length; i++) {
      const note = bar.columns[i]!.notes.find((nt) => nt.stringIndex === s);
      if (!note) continue;
      const x1 = i * 24 + 12;

      // Incoming tie from previous bar into step 0
      if (i === 0 && note.tied) {
        paths.push(`M 0 ${y - 2} Q ${(x1 - 5) / 2} ${y - 9} ${Math.max(2, x1 - 6)} ${y}`);
      }

      // Look for next note on this same string inside this bar
      let nextInBarIdx = -1;
      for (let j = i + 1; j < bar.columns.length; j++) {
        if (bar.columns[j]!.notes.some((nt) => nt.stringIndex === s)) {
          nextInBarIdx = j;
          break;
        }
      }

      if (nextInBarIdx >= 0) {
        const nextNote = bar.columns[nextInBarIdx]!.notes.find((nt) => nt.stringIndex === s);
        if (nextNote?.tied && nextNote.fret === note.fret) {
          const x2 = nextInBarIdx * 24 + 12;
          const midX = (x1 + x2) / 2;
          paths.push(`M ${x1 + 5} ${y} Q ${midX} ${y - 10} ${x2 - 5} ${y}`);
        }
      } else if (nextBarFirstCol) {
        // Outgoing cross-barline tie into next bar step 0
        const nextBarNote = nextBarFirstCol.notes.find(
          (nt) => nt.stringIndex === s && nt.tied && nt.fret === note.fret,
        );
        if (nextBarNote) {
          const midX = (x1 + 5 + viewW) / 2;
          paths.push(`M ${x1 + 5} ${y} Q ${midX} ${y - 10} ${viewW} ${y - 2}`);
        }
      }
    }
  }

  if (paths.length === 0) return null;

  return (
    <svg
      className={styles.tieArcsSvg}
      viewBox={`0 0 ${viewW} ${viewH}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {paths.map((d, idx) => (
        <path
          key={idx}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.35}
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
});

interface MemoMeasureProps {
  bar: TabBar;
  nextBarFirstCol?: TabColumn;
  stringLabels: readonly string[];
  isLastBarOfSong: boolean;
  systemHasArticulations: boolean;
  activeStep: number;
  loopEnabled: boolean;
  loopStartStep: number;
  loopEndStep: number;
  hasLoopStartHandle: boolean;
  hasLoopEndHandle: boolean;
  barMatchStates: string;
  isPlaying: boolean;
  onStartNewDrag: (pos: TabPos, clientX: number, clientY: number) => void;
  onStartResizeDrag: (edge: 'start' | 'end') => void;
  onJumpToPos: (pos: TabPos) => void;
}

/**
 * Memoized single measure: only re-renders when ITS OWN playhead step, loop slice,
 * or live match state changes — skipping all 250+ unaffected measures during drag!
 */
const TabMeasureView = memo(function TabMeasureView({
  bar,
  nextBarFirstCol,
  stringLabels,
  isLastBarOfSong,
  systemHasArticulations,
  activeStep,
  loopEnabled,
  loopStartStep,
  loopEndStep,
  hasLoopStartHandle,
  hasLoopEndHandle,
  barMatchStates,
  isPlaying,
  onStartNewDrag,
  onStartResizeDrag,
  onJumpToPos,
}: MemoMeasureProps) {
  const pmSpans = useMemo(() => {
    const spans: Array<{ start: number; end: number }> = [];
    let spanStart = -1;
    let spanEnd = -1;
    for (let i = 0; i < bar.columns.length; i++) {
      const col = bar.columns[i]!;
      if (col.notes.length === 0) continue;
      const muted = Boolean(col.isPalmMuted || col.notes.some((n) => n.technique === 'pm'));
      if (muted) {
        if (spanStart < 0) spanStart = i;
        spanEnd = i;
      } else if (spanStart >= 0) {
        spans.push({ start: spanStart, end: spanEnd });
        spanStart = -1;
        spanEnd = -1;
      }
    }
    if (spanStart >= 0) spans.push({ start: spanStart, end: spanEnd });
    return spans;
  }, [bar.columns]);
  const colGridStyle = useMemo(
    () => ({ gridTemplateColumns: `repeat(${bar.columns.length}, minmax(0, 1fr))` }),
    [bar.columns.length],
  );

  return (
    <div
      className={[styles.measure, isLastBarOfSong ? styles.measureFinal : ''].filter(Boolean).join(' ')}
    >
      <div className={`${styles.measureMetaRow} ${systemHasArticulations ? styles.measureMetaTall : ''}`}>
        <button
          type="button"
          className={`${styles.measureNumBtn} mono-tabular`}
          onClick={() => onJumpToPos({ bar: bar.index, step: 0 })}
          title={
            isPlaying
              ? `Jump playback to measure ${bar.barNumber ?? bar.index + 1}`
              : `Move cursor to measure ${bar.barNumber ?? bar.index + 1}`
          }
        >
          {bar.barNumber ?? bar.index + 1}
        </button>
        {(bar.section || bar.bpm) && (
          <span className={styles.measureSectionTag}>
            {bar.section ?? ''}
            {bar.section && bar.bpm ? ' · ' : ''}
            {bar.bpm ? `♩=${bar.bpm}` : ''}
          </span>
        )}
        <MeasureArticulationRow columns={bar.columns} />
      </div>

      <div
        className={styles.measureStaff}
        data-measure-bar={bar.index}
        data-measure-steps={bar.columns.length}
      >
        <MeasureTieArcsSvg bar={bar} nextBarFirstCol={nextBarFirstCol} stringCount={stringLabels.length} />
        <div className={styles.columnOverlayGrid} style={colGridStyle}>
          {bar.columns.map((col, idx) => {
            const isActiveCol = activeStep === col.stepInBar;
            const matchChar = barMatchStates[idx];
            const inLoop = loopStartStep >= 0 && col.stepInBar >= loopStartStep && col.stepInBar <= loopEndStep;
            const isLoopStart = hasLoopStartHandle && col.stepInBar === loopStartStep;
            const isLoopEnd = hasLoopEndHandle && col.stepInBar === loopEndStep;

            return (
              <div
                key={col.id}
                className={[
                  styles.colLane,
                  loopEnabled ? styles.colLaneLoopMode : '',
                  inLoop ? styles.colLaneLooped : '',
                  isActiveCol ? styles.colLaneActive : '',
                  matchChar === 'h' ? styles.colLaneHit : '',
                  matchChar === 'm' ? styles.colLaneMiss : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                title={
                  loopEnabled
                    ? `Bar ${bar.index + 1}.${col.stepInBar + 1} — ${isPlaying ? 'click to jump playback' : 'click to move cursor'}, drag to set loop`
                    : `Bar ${bar.index + 1}.${col.stepInBar + 1} — ${isPlaying ? 'click to jump playback here' : 'click to move cursor here'}`
                }
                onPointerDown={(e) => {
                  if (e.button !== 0 || !loopEnabled) return;
                  e.preventDefault();
                  onStartNewDrag({ bar: bar.index, step: col.stepInBar }, e.clientX, e.clientY);
                }}
                onClick={() => {
                  if (!loopEnabled) {
                    onJumpToPos({ bar: bar.index, step: col.stepInBar });
                  }
                }}
              >
                {isLoopStart && (
                  <button
                    type="button"
                    className={`${styles.loopHandle} ${styles.loopHandleStart}`}
                    aria-label="Drag to adjust loop start"
                    title="Drag to adjust loop start"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onStartResizeDrag('start');
                    }}
                  />
                )}
                {isLoopEnd && (
                  <button
                    type="button"
                    className={`${styles.loopHandle} ${styles.loopHandleEnd}`}
                    aria-label="Drag to adjust loop end"
                    title="Drag to adjust loop end"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onStartResizeDrag('end');
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>

        {stringLabels.map((strLabel, sIdx) => (
          <div key={`${sIdx}-${strLabel}`} className={styles.continuousStringLine}>
            <div className={styles.stringCells} style={colGridStyle}>
              {bar.columns.map((col, idx) => {
                const note = col.notes.find((n) => n.stringIndex === sIdx);
                const isActiveCol = activeStep === col.stepInBar;
                const matchChar = barMatchStates[idx];
                return (
                  <div key={col.id} className={styles.noteSlot}>
                    {note && (
                      <span
                        className={[
                          styles.engravedFret,
                          'mono-tabular',
                          note.tied ? styles.fretTied : '',
                          isActiveCol ? styles.fretActive : '',
                          matchChar === 'h' ? styles.fretHit : '',
                          matchChar === 'm' ? styles.fretMiss : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        {note.tied ? `(${note.fret})` : note.fret}
                        {!note.tied && note.technique === 's' ? '/' : ''}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className={styles.measureFooter}>
        <MeasureRhythmSvg columns={bar.columns} stepsPerBar={bar.stepsPerBar} beats={bar.beats} />
        {pmSpans.length > 0 && (
          <div className={styles.pmGrid} style={colGridStyle} aria-label="Palm muted spans">
            {pmSpans.map((span) => (
              <div
                key={`${span.start}-${span.end}`}
                className={`${styles.pmRail} ${span.start === span.end ? styles.pmRailSingle : ''} mono-tabular`}
                style={{ gridColumn: `${span.start + 1} / ${span.end + 2}` }}
              >
                <span>P.M.</span>
                {span.end > span.start && <span className={styles.pmDashLine} />}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});

interface TabSystemGroup {
  readonly bars: readonly TabBar[];
  readonly startOffset: number;
  readonly hasArticulations: boolean;
  readonly gridTemplateColumns: string;
}

interface TabSystemRowProps {
  readonly sys: TabSystemGroup;
  readonly sysIdx: number;
  readonly allBars: readonly TabBar[];
  readonly stringLabels: readonly string[];
  readonly isDeferred: boolean;
  readonly activeBarIdx: number;
  readonly activeStep: number;
  readonly loopEnabled: boolean;
  readonly systemLoop: TabLoopRange | null;
  readonly hasMatchEntries: boolean;
  readonly matchMap: Record<string, 'hit' | 'miss'>;
  readonly isPlaying: boolean;
  readonly onStartNewDrag: (pos: TabPos, clientX: number, clientY: number) => void;
  readonly onStartResizeDrag: (edge: 'start' | 'end') => void;
  readonly onJumpToPos: (pos: TabPos) => void;
  readonly activeRef?: (el: HTMLDivElement | null) => void;
}

/**
 * Memoized staff system row: skips all ~50 unaffected rows when the playhead advances inside
 * the active bar, cutting per-step React reconciliation work from O(bars) to O(systems).
 */
const TabSystemRow = memo(function TabSystemRow({
  sys,
  sysIdx,
  allBars,
  stringLabels,
  isDeferred,
  activeBarIdx,
  activeStep,
  loopEnabled,
  systemLoop,
  hasMatchEntries,
  matchMap,
  isPlaying,
  onStartNewDrag,
  onStartResizeDrag,
  onJumpToPos,
  activeRef,
}: TabSystemRowProps) {
  const measuresGridStyle = useMemo(
    () => ({ gridTemplateColumns: sys.gridTemplateColumns }),
    [sys.gridTemplateColumns],
  );

  return (
    <div
      ref={activeRef}
      className={`${styles.tabSystem} ${isDeferred ? styles.tabSystemDeferred : styles.tabSystemContained}`}
    >
      <div
        className={`${styles.systemClef} ${sysIdx === 0 ? styles.systemClefFirst : ''}`}
        aria-hidden="true"
      >
        <div
          className={`${styles.clefHeaderSpacer} ${sys.hasArticulations ? styles.clefHeaderTall : ''}`}
        />
        <div className={styles.clefStaff}>
          <div className={styles.clefLinesBackdrop}>
            {stringLabels.map((l, sIdx) => (
              <div key={`${sIdx}-${l}`} className={styles.clefLine} />
            ))}
          </div>
          {sysIdx === 0 ? (
            <div className={styles.clefSignatureInner}>
              <div className={styles.tabWordClef}>
                <span>T</span>
                <span>A</span>
                <span>B</span>
              </div>
              <div className={styles.timeSigStack}>
                <span>{sys.bars[0]?.beats ?? 4}</span>
                <span>4</span>
              </div>
            </div>
          ) : (
            <div className={styles.clefTuningStack}>
              {stringLabels.map((label, sIdx) => (
                <span key={`${sIdx}-${label}`} className={`${styles.clefStringLabel} mono-tabular`}>
                  {label}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className={styles.clefFooterSpacer} />
      </div>

      <div className={styles.systemMeasures} style={measuresGridStyle}>
        {sys.bars.map((bar, bPos) => {
          const globalPos = sys.startOffset + bPos;
          const [loopStartStep, loopEndStep] = getBarLoopSlice(bar.index, bar.columns.length, systemLoop);
          const barMatchStates = hasMatchEntries
            ? bar.columns
                .map((c) => {
                  const s = matchMap[c.id];
                  return s === 'hit' ? 'h' : s === 'miss' ? 'm' : '.';
                })
                .join('')
            : '';

          return (
            <TabMeasureView
              key={bar.index}
              bar={bar}
              nextBarFirstCol={allBars[globalPos + 1]?.columns[0]}
              stringLabels={stringLabels}
              isLastBarOfSong={globalPos === allBars.length - 1}
              systemHasArticulations={sys.hasArticulations}
              activeStep={activeBarIdx === bar.index ? activeStep : -1}
              loopEnabled={loopEnabled}
              loopStartStep={loopStartStep}
              loopEndStep={loopEndStep}
              hasLoopStartHandle={systemLoop !== null && systemLoop.startBar === bar.index}
              hasLoopEndHandle={systemLoop !== null && systemLoop.endBar === bar.index}
              barMatchStates={barMatchStates}
              isPlaying={isPlaying}
              onStartNewDrag={onStartNewDrag}
              onStartResizeDrag={onStartResizeDrag}
              onJumpToPos={onJumpToPos}
            />
          );
        })}
      </div>
    </div>
  );
});

/**
 * Engraved Ultimate Guitar-style continuous 6-string TAB sheet renderer optimized for
 * 60–120 FPS playback & loop dragging even on 250+ bar songs via per-system & per-measure
 * memoization, cached numeric hitboxes, rAF coalescing, and CSS content-visibility containment.
 */
export const TabSheetView = memo(function TabSheetView({
  bars,
  bpm,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  activeCursor,
  matchMap,
  loopEnabled,
  loopRange,
  isPlaying,
  zoom = 1,
  showTopMeta = true,
  autoScrollMode = 'nearest',
  onLoopRangeChange,
  onJumpToPos,
}: TabSheetViewProps) {
  const stringLabels = useMemo(() => getTuningStringLabels(tuning), [tuning]);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const activeSystemRef = useRef<HTMLDivElement | null>(null);

  // Pointer & drag state kept local to TabSheetView so TabPlayer & audio engine never re-render per frame
  const dragAnchorRef = useRef<TabPos | null>(null);
  const pointerDownOriginRef = useRef<{ x: number; y: number } | null>(null);
  const hasDraggedRef = useRef(false);
  const cachedBoxesRef = useRef<CachedMeasureBox[]>([]);
  const lastHoveredRef = useRef<TabPos | null>(null);
  const latestDraftRef = useRef<TabLoopRange | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null);

  const [isPointerTracking, setIsPointerTracking] = useState(false);
  const [isDraggingLoop, setIsDraggingLoop] = useState(false);
  const [draftLoop, setDraftLoop] = useState<TabLoopRange | null>(null);
  const [containerWidthPx, setContainerWidthPx] = useState<number>(DEFAULT_CONTAINER_WIDTH_PX);

  // Measure available container width so we pack as many fixed-size measures per row as fit
  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const updateWidth = (nextWidth: number) => {
      const rounded = Math.floor(nextWidth);
      if (rounded > 0) {
        setContainerWidthPx((prev) => (Math.abs(prev - rounded) >= 4 ? rounded : prev));
      }
    };
    updateWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) updateWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const visibleLoop = loopEnabled ? (isDraggingLoop ? draftLoop : loopRange) : null;
  const activeBarIdx = activeCursor?.bar ?? -1;

  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const activeStep = activeCursor?.step ?? -1;

  const setActiveSystemNode = useCallback((el: HTMLDivElement | null) => {
    activeSystemRef.current = el;
  }, []);

  const systems = useMemo<readonly TabSystemGroup[]>(() => {
    const clefWidth = Math.round(FIXED_CLEF_WIDTH_PX * safeZoom);
    const minBarWidth = Math.round(FIXED_MIN_MEASURE_PX * safeZoom);
    const maxRowWidth = Math.max(clefWidth + minBarWidth, containerWidthPx);
    const grouped: TabSystemGroup[] = [];
    let currentBars: TabBar[] = [];
    let currentStartOffset = 0;
    let usedWidth = clefWidth;

    const flushRow = () => {
      if (currentBars.length === 0) return;
      const hasArticulations = currentBars.some((b) =>
        b.columns.some((c) =>
          c.notes.some(
            (n) =>
              n.technique === 'b' ||
              n.technique === 'v' ||
              n.technique === 'h' ||
              n.technique === 'p',
          ),
        ),
      );
      const gridTemplateColumns = currentBars
        .map((b) => `${getFixedMeasureWidthPx(b, safeZoom)}px`)
        .join(' ');
      grouped.push({
        bars: currentBars,
        startOffset: currentStartOffset,
        hasArticulations,
        gridTemplateColumns,
      });
    };

    for (let i = 0; i < bars.length; i += 1) {
      const bar = bars[i]!;
      const barWidth = getFixedMeasureWidthPx(bar, safeZoom);
      if (currentBars.length > 0 && usedWidth + barWidth > maxRowWidth) {
        flushRow();
        currentBars = [];
        currentStartOffset = i;
        usedWidth = clefWidth;
      }
      currentBars.push(bar);
      usedWidth += barWidth;
    }
    flushRow();
    return grouped;
  }, [bars, containerWidthPx, safeZoom]);

  const activeSystemIdx = useMemo(
    () =>
      activeBarIdx >= 0
        ? systems.findIndex((sys) => sys.bars.some((b) => b.index === activeBarIdx))
        : -1,
    [systems, activeBarIdx],
  );

  useEffect(() => {
    if (autoScrollMode === 'none' || activeSystemIdx < 0 || !activeSystemRef.current) return;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = prefersReducedMotion ? 'auto' : 'smooth';

    if (autoScrollMode === 'container-top') {
      const el = activeSystemRef.current;
      const scroller = el.closest('[data-tab-scroll-viewport]') as HTMLElement | null;
      if (scroller) {
        const targetTop =
          el.offsetParent === scroller
            ? Math.max(0, el.offsetTop - 8)
            : Math.max(0, scroller.scrollTop + (el.getBoundingClientRect().top - scroller.getBoundingClientRect().top) - 8);
        if (Math.abs(scroller.scrollTop - targetTop) >= 4) {
          scroller.scrollTo({ top: targetTop, behavior });
        }
        return;
      }
    }
    activeSystemRef.current.scrollIntoView({ behavior, block: 'nearest' });
  }, [activeSystemIdx, autoScrollMode]);

  const snapshotMeasureBoxes = useCallback(() => {
    const root = sheetRef.current;
    if (!root) {
      cachedBoxesRef.current = [];
      return;
    }
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const nodes = root.querySelectorAll<HTMLElement>('[data-measure-bar]');
    const boxes: CachedMeasureBox[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i]!;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const barIndex = Number(el.dataset.measureBar);
      const stepsPerBar = Number(el.dataset.measureSteps) || 8;
      boxes.push({
        barIndex,
        stepsPerBar,
        left: rect.left + scrollX,
        right: rect.right + scrollX,
        top: rect.top + scrollY,
        bottom: rect.bottom + scrollY,
      });
    }
    cachedBoxesRef.current = boxes;
  }, []);

  useEffect(() => {
    if (!isPointerTracking) return;

    const flushDragFrame = () => {
      rafIdRef.current = null;
      const pt = pendingPointerRef.current;
      const anchor = dragAnchorRef.current;
      if (!pt || !anchor) return;
      const hovered = resolvePosFromBoxes(cachedBoxesRef.current, pt.x + window.scrollX, pt.y + window.scrollY);
      if (!hovered) return;

      if (!hasDraggedRef.current) {
        const origin = pointerDownOriginRef.current;
        const dist = origin ? Math.hypot(pt.x - origin.x, pt.y - origin.y) : Infinity;
        const movedToOtherStep = hovered.bar !== anchor.bar || hovered.step !== anchor.step;
        if (dist < LOOP_DRAG_THRESHOLD_PX && !movedToOtherStep) return;
        hasDraggedRef.current = true;
        setIsDraggingLoop(true);
      }

      const prev = lastHoveredRef.current;
      if (prev && prev.bar === hovered.bar && prev.step === hovered.step && latestDraftRef.current) return;
      lastHoveredRef.current = hovered;
      const nextRange = normalizeLoopRange(anchor, hovered);
      latestDraftRef.current = nextRange;
      setDraftLoop(nextRange);
    };

    const onPointerMove = (e: PointerEvent) => {
      pendingPointerRef.current = { x: e.clientX, y: e.clientY };
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(flushDragFrame);
      }
    };

    const onPointerEnd = (e: PointerEvent) => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      const wasDrag = hasDraggedRef.current;
      const anchor = dragAnchorRef.current;
      const committed = latestDraftRef.current;
      dragAnchorRef.current = null;
      pointerDownOriginRef.current = null;
      hasDraggedRef.current = false;
      lastHoveredRef.current = null;
      pendingPointerRef.current = null;
      cachedBoxesRef.current = [];
      setIsPointerTracking(false);
      setIsDraggingLoop(false);
      setDraftLoop(null);

      if (wasDrag) {
        if (committed) {
          onLoopRangeChange(committed);
        }
      } else if (e.type === 'pointerup' && anchor) {
        onJumpToPos(anchor);
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
    };
  }, [isPointerTracking, onLoopRangeChange, onJumpToPos]);

  const startNewLoopDrag = useCallback(
    (pos: TabPos, clientX: number, clientY: number) => {
      if (!loopEnabled) return;
      snapshotMeasureBoxes();
      dragAnchorRef.current = pos;
      pointerDownOriginRef.current = { x: clientX, y: clientY };
      hasDraggedRef.current = false;
      lastHoveredRef.current = pos;
      latestDraftRef.current = null;
      setIsPointerTracking(true);
    },
    [loopEnabled, snapshotMeasureBoxes],
  );

  const startResizeLoopDrag = useCallback(
    (edge: 'start' | 'end') => {
      const current = latestDraftRef.current ?? loopRange;
      if (!loopEnabled || !current) return;
      snapshotMeasureBoxes();
      dragAnchorRef.current =
        edge === 'start'
          ? { bar: current.endBar, step: current.endStep }
          : { bar: current.startBar, step: current.startStep };
      pointerDownOriginRef.current = null;
      hasDraggedRef.current = true;
      lastHoveredRef.current =
        edge === 'start'
          ? { bar: current.startBar, step: current.startStep }
          : { bar: current.endBar, step: current.endStep };
      latestDraftRef.current = current;
      setDraftLoop(current);
      setIsDraggingLoop(true);
      setIsPointerTracking(true);
    },
    [loopEnabled, loopRange, snapshotMeasureBoxes],
  );

  const hasMatchEntries = useMemo(() => Object.keys(matchMap).length > 0, [matchMap]);

  if (bars.length === 0) {
    return (
      <p className={styles.emptyMsg}>
        No playable {tuning.stringCount}-string bars parsed yet. Click &quot;Edit Tab&quot; or upload a tab PDF.
      </p>
    );
  }

  return (
    <div
      ref={sheetRef}
      className={[
        styles.sheetContainer,
        loopEnabled ? styles.sheetLoopMode : '',
        isDraggingLoop ? styles.sheetDragging : '',
        isPlaying ? styles.sheetPlaying : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ '--string-count': tuning.stringCount, '--tab-zoom': safeZoom } as CSSProperties}
      role="region"
      aria-label={`Continuous ${tuning.stringCount}-string guitar tablature`}
    >
      {showTopMeta && (
        <div className={styles.sheetTopMeta}>
          <span>
            Tuning: <strong>{formatTuningSummary(tuning)}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="mono-tabular">
            <strong>♩ = {bpm}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>{bars.length} measures</span>
        </div>
      )}

      {systems.map((sys, sysIdx) => {
        const isSystemActive = sysIdx === activeSystemIdx;
        // Keep initial fold + a 4-row lookahead/lookbehind window pre-laid-out to prevent mid-scroll pop-in
        const isDeferredBelowFold =
          sysIdx >= 3 && (activeSystemIdx < 0 || Math.abs(sysIdx - activeSystemIdx) > 4);
        const firstBarIdx = sys.bars[0]?.index ?? -1;
        const lastBarIdx = sys.bars[sys.bars.length - 1]?.index ?? -1;
        const systemLoop =
          visibleLoop && visibleLoop.endBar >= firstBarIdx && visibleLoop.startBar <= lastBarIdx
            ? visibleLoop
            : null;

        return (
          <TabSystemRow
            key={sysIdx}
            sys={sys}
            sysIdx={sysIdx}
            allBars={bars}
            stringLabels={stringLabels}
            isDeferred={isDeferredBelowFold}
            activeBarIdx={isSystemActive ? activeBarIdx : -1}
            activeStep={isSystemActive ? activeStep : -1}
            loopEnabled={loopEnabled}
            systemLoop={systemLoop}
            hasMatchEntries={hasMatchEntries}
            matchMap={matchMap}
            isPlaying={isPlaying}
            onStartNewDrag={startNewLoopDrag}
            onStartResizeDrag={startResizeLoopDrag}
            onJumpToPos={onJumpToPos}
            activeRef={isSystemActive ? setActiveSystemNode : undefined}
          />
        );
      })}
    </div>
  );
});
