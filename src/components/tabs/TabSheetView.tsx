import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TabBar, TabColumn, TabNote } from '../../domain/tabModel';
import {
  normalizeLoopRange,
  type TabLoopRange,
  type TabPos,
} from '../../audio/guitarSynth';
import styles from './TabPlayer.module.css';

const STRING_LABELS = ['e', 'B', 'G', 'D', 'A', 'E'] as const;
const BARS_PER_SYSTEM = 4;

interface TabSheetViewProps {
  bars: readonly TabBar[];
  bpm: number;
  activeCursor: { bar: number; step: number } | null;
  matchMap: Record<string, 'hit' | 'miss'>;
  loopEnabled: boolean;
  loopRange: TabLoopRange | null;
  isPlaying: boolean;
  onLoopRangeChange: (next: TabLoopRange) => void;
  onJumpToPos: (pos: TabPos) => void;
  onPreviewNote: (note: TabNote) => void;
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

/** Renders authentic beamed eighth/sixteenth rhythm stems & flags below each measure (UG engraved style). */
const MeasureRhythmSvg = memo(function MeasureRhythmSvg({
  columns,
  stepsPerBar,
}: {
  columns: readonly TabColumn[];
  stepsPerBar: number;
}) {
  const n = Math.max(1, columns.length);
  const viewW = n * 24;
  const viewH = 22;
  const beatSteps = Math.max(1, Math.round(stepsPerBar / 4));
  const isSixteenthGrid = stepsPerBar >= 16;

  const beatGroups: number[][] = [];
  for (let b = 0; b < 4; b++) {
    const start = b * beatSteps;
    const end = Math.min(n, start + beatSteps);
    const activeSteps: number[] = [];
    for (let s = start; s < end; s++) {
      if ((columns[s]?.notes.length ?? 0) > 0) activeSteps.push(s);
    }
    if (activeSteps.length > 0) beatGroups.push(activeSteps);
  }

  return (
    <svg
      className={styles.rhythmSvg}
      viewBox={`0 0 ${viewW} ${viewH}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {columns.map((col, idx) => {
        if (col.notes.length === 0) return null;
        const x = idx * 24 + 12;
        return (
          <line
            key={col.id}
            x1={x}
            y1={2}
            x2={x}
            y2={18}
            stroke="currentColor"
            strokeWidth={1.35}
          />
        );
      })}
      {beatGroups.map((group, gIdx) => {
        if (group.length >= 2) {
          const x1 = group[0]! * 24 + 12;
          const x2 = group[group.length - 1]! * 24 + 12;
          return (
            <g key={gIdx}>
              <line x1={x1} y1={18} x2={x2} y2={18} stroke="currentColor" strokeWidth={2.6} />
              {isSixteenthGrid && group.length >= 3 && (
                <line x1={x1} y1={14} x2={x2} y2={14} stroke="currentColor" strokeWidth={2.0} />
              )}
            </g>
          );
        }
        const s = group[0]!;
        if (s % beatSteps !== 0) {
          const x = s * 24 + 12;
          return (
            <path
              key={gIdx}
              d={`M ${x} 18 Q ${x + 7} 15 ${x + 5} 9`}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
            />
          );
        }
        return null;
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
              <svg className={styles.bendSvg} viewBox="0 0 22 24">
                <path d="M 4 23 Q 15 22 15 7" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <path d="M 12 10 L 15 5 L 18 10" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <text x="15" y="4" textAnchor="middle" fontSize="6.5" fill="currentColor">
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

interface MemoMeasureProps {
  bar: TabBar;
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
  onStartNewDrag: (pos: TabPos) => void;
  onStartResizeDrag: (edge: 'start' | 'end') => void;
  onJumpToPos: (pos: TabPos) => void;
  onPreviewNote: (note: TabNote) => void;
}

/**
 * Memoized single measure: only re-renders when ITS OWN playhead step, loop slice,
 * or live match state changes — skipping all 250+ unaffected measures during drag!
 */
const TabMeasureView = memo(function TabMeasureView({
  bar,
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
  onPreviewNote,
}: MemoMeasureProps) {
  const hasPalmMutes = useMemo(
    () => bar.columns.some((c) => c.notes.some((n) => n.technique === 'pm')),
    [bar.columns],
  );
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
            isPlaying ? `Jump playback to measure ${bar.index + 1}` : `Start from measure ${bar.index + 1}`
          }
        >
          {bar.index + 1}
        </button>
        <MeasureArticulationRow columns={bar.columns} />
      </div>

      <div
        className={styles.measureStaff}
        data-measure-bar={bar.index}
        data-measure-steps={bar.columns.length}
      >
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
                  loopEnabled ? styles.colLaneInteractive : '',
                  inLoop ? styles.colLaneLooped : '',
                  isActiveCol ? styles.colLaneActive : '',
                  matchChar === 'h' ? styles.colLaneHit : '',
                  matchChar === 'm' ? styles.colLaneMiss : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onPointerDown={(e) => {
                  if (!loopEnabled) return;
                  e.preventDefault();
                  onStartNewDrag({ bar: bar.index, step: col.stepInBar });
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

        {STRING_LABELS.map((strLabel, sIdx) => (
          <div key={strLabel} className={styles.continuousStringLine}>
            <div className={styles.stringCells} style={colGridStyle}>
              {bar.columns.map((col, idx) => {
                const note = col.notes.find((n) => n.stringIndex === sIdx);
                const isActiveCol = activeStep === col.stepInBar;
                const matchChar = barMatchStates[idx];
                return (
                  <div key={col.id} className={styles.noteSlot}>
                    {note && (
                      <button
                        type="button"
                        className={[
                          styles.engravedFret,
                          'mono-tabular',
                          isActiveCol ? styles.fretActive : '',
                          matchChar === 'h' ? styles.fretHit : '',
                          matchChar === 'm' ? styles.fretMiss : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onClick={() => onPreviewNote(note)}
                        title={`String ${sIdx + 1} (${strLabel}), Fret ${note.fret} — click to preview`}
                      >
                        {note.fret}
                        {note.technique === 's' ? '/' : ''}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className={styles.measureFooter}>
        <MeasureRhythmSvg columns={bar.columns} stepsPerBar={bar.stepsPerBar} />
        {hasPalmMutes && (
          <div className={`${styles.pmRail} mono-tabular`} aria-label="Palm muted">
            <span>P.M.</span>
            <span className={styles.pmDashLine} />
          </div>
        )}
      </div>
    </div>
  );
});

/**
 * Engraved Ultimate Guitar-style continuous 6-string TAB sheet renderer optimized for
 * 60–120 FPS loop dragging even on 250+ bar songs via per-measure memoization,
 * cached numeric hitboxes, rAF coalescing, and CSS content-visibility containment.
 */
export function TabSheetView({
  bars,
  bpm,
  activeCursor,
  matchMap,
  loopEnabled,
  loopRange,
  isPlaying,
  onLoopRangeChange,
  onJumpToPos,
  onPreviewNote,
}: TabSheetViewProps) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const activeSystemRef = useRef<HTMLDivElement | null>(null);

  // Drag state kept local to TabSheetView so TabPlayer & audio engine never re-render per frame
  const dragAnchorRef = useRef<TabPos | null>(null);
  const cachedBoxesRef = useRef<CachedMeasureBox[]>([]);
  const lastHoveredRef = useRef<TabPos | null>(null);
  const latestDraftRef = useRef<TabLoopRange | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null);

  const [isDraggingLoop, setIsDraggingLoop] = useState(false);
  const [draftLoop, setDraftLoop] = useState<TabLoopRange | null>(null);

  const visibleLoop = loopEnabled ? (isDraggingLoop ? draftLoop : loopRange) : null;
  const activeBarIdx = activeCursor?.bar ?? -1;
  const activeSystemIdx = activeBarIdx >= 0 ? Math.floor(activeBarIdx / BARS_PER_SYSTEM) : -1;

  useEffect(() => {
    if (activeSystemIdx < 0 || !activeSystemRef.current) return;
    activeSystemRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [activeSystemIdx]);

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
    if (!isDraggingLoop) return;

    const flushDragFrame = () => {
      rafIdRef.current = null;
      const pt = pendingPointerRef.current;
      const anchor = dragAnchorRef.current;
      if (!pt || !anchor) return;
      const hovered = resolvePosFromBoxes(cachedBoxesRef.current, pt.x + window.scrollX, pt.y + window.scrollY);
      if (!hovered) return;
      const prev = lastHoveredRef.current;
      if (prev && prev.bar === hovered.bar && prev.step === hovered.step) return;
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

    const onPointerUp = () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      const committed = latestDraftRef.current;
      dragAnchorRef.current = null;
      lastHoveredRef.current = null;
      pendingPointerRef.current = null;
      cachedBoxesRef.current = [];
      setIsDraggingLoop(false);
      setDraftLoop(null);
      if (committed) {
        onLoopRangeChange(committed);
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [isDraggingLoop, onLoopRangeChange]);

  const startNewLoopDrag = useCallback(
    (pos: TabPos) => {
      if (!loopEnabled) return;
      snapshotMeasureBoxes();
      dragAnchorRef.current = pos;
      lastHoveredRef.current = pos;
      const initial = normalizeLoopRange(pos, pos);
      latestDraftRef.current = initial;
      setDraftLoop(initial);
      setIsDraggingLoop(true);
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
      lastHoveredRef.current =
        edge === 'start'
          ? { bar: current.startBar, step: current.startStep }
          : { bar: current.endBar, step: current.endStep };
      latestDraftRef.current = current;
      setDraftLoop(current);
      setIsDraggingLoop(true);
    },
    [loopEnabled, loopRange, snapshotMeasureBoxes],
  );

  const systems = useMemo(() => {
    const grouped: Array<{ bars: TabBar[]; hasArticulations: boolean }> = [];
    for (let i = 0; i < bars.length; i += BARS_PER_SYSTEM) {
      const slice = bars.slice(i, i + BARS_PER_SYSTEM);
      const hasArticulations = slice.some((b) =>
        b.columns.some((c) =>
          c.notes.some(
            (n) => n.technique === 'b' || n.technique === 'v' || n.technique === 'h' || n.technique === 'p',
          ),
        ),
      );
      grouped.push({ bars: slice, hasArticulations });
    }
    return grouped;
  }, [bars]);

  const hasMatchEntries = useMemo(() => Object.keys(matchMap).length > 0, [matchMap]);

  if (bars.length === 0) {
    return (
      <p className={styles.emptyMsg}>
        No playable 6-string bars parsed yet. Click &quot;Edit Tab&quot; or upload a tab PDF.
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
      ]
        .filter(Boolean)
        .join(' ')}
      role="region"
      aria-label="Continuous 6-string guitar tablature"
    >
      <div className={styles.sheetTopMeta}>
        <span>
          Tuning: <strong>E A D G B E</strong>
        </span>
        <span aria-hidden="true">·</span>
        <span className="mono-tabular">
          <strong>♩ = {bpm}</strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>{bars.length} measures</span>
      </div>

      {systems.map((sys, sysIdx) => {
        const isSystemActive = sysIdx === activeSystemIdx;
        const isDeferredBelowFold = sysIdx >= 3;

        return (
          <div
            key={sysIdx}
            ref={isSystemActive ? activeSystemRef : null}
            className={`${styles.tabSystem} ${isDeferredBelowFold ? styles.tabSystemDeferred : styles.tabSystemContained}`}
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
                  {STRING_LABELS.map((l) => (
                    <div key={l} className={styles.clefLine} />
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
                      <span>4</span>
                      <span>4</span>
                    </div>
                  </div>
                ) : (
                  <div className={styles.clefTuningStack}>
                    {STRING_LABELS.map((label) => (
                      <span key={label} className={`${styles.clefStringLabel} mono-tabular`}>
                        {label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className={styles.clefFooterSpacer} />
            </div>

            <div
              className={styles.systemMeasures}
              style={{ gridTemplateColumns: `repeat(${sys.bars.length}, minmax(0, 1fr))` }}
            >
              {sys.bars.map((bar) => {
                const [loopStartStep, loopEndStep] = getBarLoopSlice(bar.index, bar.columns.length, visibleLoop);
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
                    isLastBarOfSong={bar.index === bars.length - 1}
                    systemHasArticulations={sys.hasArticulations}
                    activeStep={activeBarIdx === bar.index ? (activeCursor?.step ?? -1) : -1}
                    loopEnabled={loopEnabled}
                    loopStartStep={loopStartStep}
                    loopEndStep={loopEndStep}
                    hasLoopStartHandle={visibleLoop !== null && visibleLoop.startBar === bar.index}
                    hasLoopEndHandle={visibleLoop !== null && visibleLoop.endBar === bar.index}
                    barMatchStates={barMatchStates}
                    isPlaying={isPlaying}
                    onStartNewDrag={startNewLoopDrag}
                    onStartResizeDrag={startResizeLoopDrag}
                    onJumpToPos={onJumpToPos}
                    onPreviewNote={onPreviewNote}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
