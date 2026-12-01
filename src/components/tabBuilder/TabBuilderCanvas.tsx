import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import type { TabBar, TabColumn } from '../../domain/tabModel';
import {
  DEFAULT_SHEET_WIDTH_PX,
  packBarsIntoFixedSystems,
} from '../../domain/tabSheetLayout';
import {
  isStepInSelection,
  normalizeSelectionRange,
  type TabCursor,
  type TabSelectionRange,
  type TabStepPos,
} from '../../domain/tabBuilder';
import styles from './TabBuilder.module.css';

const DRAG_THRESHOLD_PX = 6;
const CANVAS_HORIZONTAL_PADDING_PX = 24;

interface CachedBarBox {
  barIndex: number;
  stepsPerBar: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Pure O(M) arithmetic hit-test against cached measure boxes — zero DOM layout reads during drag. */
function resolveStepFromBoxes(
  boxes: readonly CachedBarBox[],
  clientX: number,
  clientY: number,
): TabStepPos | null {
  if (boxes.length === 0) return null;

  let best: CachedBarBox | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    if (clientY >= b.top - 20 && clientY <= b.bottom + 20 && clientX >= b.left && clientX <= b.right) {
      best = b;
      break;
    }
    const dy = clientY < b.top ? b.top - clientY : clientY > b.bottom ? clientY - b.bottom : 0;
    const dx = clientX < b.left ? b.left - clientX : clientX > b.right ? clientX - b.right : 0;
    const dist = dy * 4 + dx;
    if (dist < bestDist) {
      bestDist = dist;
      best = b;
    }
  }

  if (!best) return null;
  const width = Math.max(1, best.right - best.left);
  const ratio = Math.max(0, Math.min(0.9999, (clientX - best.left) / width));
  return {
    barIndex: best.barIndex,
    stepInBar: Math.floor(ratio * best.stepsPerBar),
  };
}

function rangesEqual(a: TabSelectionRange | null, b: TabSelectionRange | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.startBar === b.startBar &&
    a.startStep === b.startStep &&
    a.endBar === b.endBar &&
    a.endStep === b.endStep
  );
}

/** Duration-accurate beamed rhythm stems below each editable bar. */
const BuilderRhythmSvg = memo(function BuilderRhythmSvg({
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
  const viewH = 20;
  const sixteenthsPerStep = (beats * 4) / Math.max(1, stepsPerBar);
  const beatSteps = Math.max(1, stepsPerBar / Math.max(1, beats));

  const events: Array<{ step: number; sixteenths: number }> = [];
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i]!;
    if (col.notes.length === 0) continue;
    const minDur = col.notes.reduce((m, note) => Math.min(m, note.durationSteps ?? 1), Infinity);
    events.push({ step: i, sixteenths: Math.max(1, minDur) * sixteenthsPerStep });
  }

  const beamGroups: Array<Array<{ step: number; sixteenths: number }>> = [];
  let curGroup: Array<{ step: number; sixteenths: number }> = [];
  let curBucket = -1;

  for (const ev of events) {
    if (ev.sixteenths > 2.5) {
      if (curGroup.length) {
        beamGroups.push(curGroup);
        curGroup = [];
      }
      curBucket = -1;
      continue;
    }
    const bucket = Math.floor(ev.step / beatSteps);
    if (curGroup.length && bucket !== curBucket) {
      beamGroups.push(curGroup);
      curGroup = [];
    }
    curBucket = bucket;
    curGroup.push(ev);
  }
  if (curGroup.length) beamGroups.push(curGroup);

  return (
    <svg className={styles.rhythmSvg} viewBox={`0 0 ${viewW} ${viewH}`} preserveAspectRatio="none" aria-hidden="true">
      {events.map((ev) => {
        if (ev.sixteenths >= 14) return null;
        const x = ev.step * 24 + 12;
        const yTop = ev.sixteenths >= 7 ? 7 : 2;
        return (
          <line key={ev.step} x1={x} y1={yTop} x2={x} y2={17} stroke="currentColor" strokeWidth={1.35} />
        );
      })}
      {beamGroups.map((grp, gIdx) => {
        if (grp.length === 1) {
          const ev = grp[0]!;
          const x = ev.step * 24 + 12;
          return (
            <g key={`flag-${gIdx}`}>
              <path d={`M ${x} 17 L ${x + 6} 14`} stroke="currentColor" strokeWidth={1.6} fill="none" />
              {ev.sixteenths <= 1.25 && (
                <path d={`M ${x} 13 L ${x + 6} 10`} stroke="currentColor" strokeWidth={1.6} fill="none" />
              )}
            </g>
          );
        }
        const x1 = grp[0]!.step * 24 + 12;
        const x2 = grp[grp.length - 1]!.step * 24 + 12;
        return (
          <g key={`beam-${gIdx}`}>
            <line x1={x1} y1={17} x2={x2} y2={17} stroke="currentColor" strokeWidth={2.4} />
            {grp.map((ev, idx) => {
              if (ev.sixteenths > 1.25) return null;
              const next = grp[idx + 1];
              const prev = grp[idx - 1];
              if (next && next.sixteenths <= 1.25) {
                return (
                  <line
                    key={`b16-${ev.step}`}
                    x1={ev.step * 24 + 12}
                    y1={13}
                    x2={next.step * 24 + 12}
                    y2={13}
                    stroke="currentColor"
                    strokeWidth={2.1}
                  />
                );
              }
              if (!prev || prev.sixteenths > 1.25) {
                const bx = ev.step * 24 + 12;
                const dir = next ? 1 : -1;
                return (
                  <line
                    key={`stub-${ev.step}`}
                    x1={bx}
                    y1={13}
                    x2={bx + dir * 7}
                    y2={13}
                    stroke="currentColor"
                    strokeWidth={2.1}
                  />
                );
              }
              return null;
            })}
          </g>
        );
      })}
    </svg>
  );
});

interface InlineBarLabelInputProps {
  barNumber: number;
  initialValue: string;
  onCommit: (nextLabel: string) => void;
  onCancel: () => void;
}

function InlineBarLabelInput({
  barNumber,
  initialValue,
  onCommit,
  onCancel,
}: InlineBarLabelInputProps) {
  const [draft, setDraft] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  return (
    <input
      ref={inputRef}
      type="text"
      className={styles.inlineLabelInput}
      value={draft}
      placeholder="Section label…"
      aria-label={`Bar ${barNumber} label`}
      onChange={(e) => setDraft(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          onCommit(draft.trim());
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelledRef.current = true;
          onCancel();
        }
      }}
      onBlur={() => {
        if (!cancelledRef.current) {
          onCommit(draft.trim());
        }
      }}
    />
  );
}

interface TabBuilderCanvasProps {
  id: string;
  bars: readonly TabBar[];
  tuning?: GuitarTuningConfig;
  cursor: TabCursor;
  selection: TabSelectionRange | null;
  playCursor: { bar: number; step: number } | null;
  editingLabelBarIndex: number | null;
  onSelectCell: (next: TabCursor, extendSelection: boolean) => void;
  onSelectionChange: (range: TabSelectionRange | null) => void;
  onEditBarLabel: (barIndex: number) => void;
  onCommitBarLabel: (barIndex: number, section: string) => void;
  onCancelBarLabel: () => void;
  onBarContextMenu: (barIndex: number, x: number, y: number) => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * Interactive 6-line engraved guitar TAB canvas with Guitar-Pro-style keyboard editing,
 * zero-lag cached-geometry drag selection across sequential notes/bars, loop region brackets,
 * clickable bar labels, and right-click bar context menus.
 */
export function TabBuilderCanvas({
  id,
  bars,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  cursor,
  selection,
  playCursor,
  editingLabelBarIndex,
  onSelectCell,
  onSelectionChange,
  onEditBarLabel,
  onCommitBarLabel,
  onCancelBarLabel,
  onBarContextMenu,
  onKeyDown,
}: TabBuilderCanvasProps) {
  const stringLabels = getTuningStringLabels(tuning);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const lastPointerUpAtRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const [containerWidthPx, setContainerWidthPx] = useState<number>(DEFAULT_SHEET_WIDTH_PX);

  // Measure available canvas width so wider screens pack more fixed-size bars per line without stretching notes
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const updateWidth = (rawWidth: number) => {
      const inner = Math.floor(rawWidth - CANVAS_HORIZONTAL_PADDING_PX);
      if (inner > 0) {
        setContainerWidthPx((prev) => (Math.abs(prev - inner) >= 4 ? inner : prev));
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

  const dragRef = useRef<{
    anchor: TabCursor;
    startX: number;
    startY: number;
    didDrag: boolean;
    boxes: CachedBarBox[];
    lastRange: TabSelectionRange | null;
    rafId: number | null;
    pendingX: number;
    pendingY: number;
  } | null>(null);

  const onSelectCellRef = useRef(onSelectCell);
  const onSelectionChangeRef = useRef(onSelectionChange);
  useEffect(() => {
    onSelectCellRef.current = onSelectCell;
    onSelectionChangeRef.current = onSelectionChange;
  });

  // Clean up any active drag listener on unmount
  useEffect(() => {
    return () => {
      const d = dragRef.current;
      if (d?.rafId !== null && d?.rafId !== undefined) {
        window.cancelAnimationFrame(d.rafId);
      }
      dragRef.current = null;
    };
  }, []);

  const handleCellPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>, cell: TabCursor) => {
      if (e.button !== 0 || e.ctrlKey) return;
      e.preventDefault();
      surfaceRef.current?.focus({ preventScroll: true });

      // Snapshot all measure staff bounding boxes ONCE at drag start (zero layout reads during move)
      const boxes: CachedBarBox[] = [];
      const staffEls = surfaceRef.current?.querySelectorAll<HTMLElement>('[data-bar-staff]');
      staffEls?.forEach((el) => {
        const barIndex = Number(el.dataset.barIdx);
        const stepsPerBar = Number(el.dataset.steps);
        const rect = el.getBoundingClientRect();
        if (Number.isFinite(barIndex) && Number.isFinite(stepsPerBar) && rect.width > 0) {
          boxes.push({
            barIndex,
            stepsPerBar,
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
          });
        }
      });

      const shiftHeld = e.shiftKey;
      dragRef.current = {
        anchor: cell,
        startX: e.clientX,
        startY: e.clientY,
        didDrag: false,
        boxes,
        lastRange: null,
        rafId: null,
        pendingX: e.clientX,
        pendingY: e.clientY,
      };

      const flushDragMove = () => {
        const d = dragRef.current;
        if (!d) return;
        d.rafId = null;
        const pos = resolveStepFromBoxes(d.boxes, d.pendingX, d.pendingY);
        if (!pos) return;
        const nextRange = normalizeSelectionRange(
          { barIndex: d.anchor.barIndex, stepInBar: d.anchor.stepInBar },
          pos,
        );
        if (!rangesEqual(d.lastRange, nextRange)) {
          d.lastRange = nextRange;
          onSelectionChangeRef.current(nextRange);
        }
      };

      const onWindowMove = (ev: PointerEvent) => {
        const d = dragRef.current;
        if (!d) return;
        const dist = Math.hypot(ev.clientX - d.startX, ev.clientY - d.startY);
        if (!d.didDrag && dist < DRAG_THRESHOLD_PX) return;
        if (!d.didDrag) {
          d.didDrag = true;
          setIsDragging(true);
          onSelectCellRef.current(d.anchor, false);
        }
        d.pendingX = ev.clientX;
        d.pendingY = ev.clientY;
        if (d.rafId === null) {
          d.rafId = window.requestAnimationFrame(flushDragMove);
        }
      };

      const onWindowUp = () => {
        window.removeEventListener('pointermove', onWindowMove);
        window.removeEventListener('pointerup', onWindowUp);
        window.removeEventListener('pointercancel', onWindowUp);
        const d = dragRef.current;
        dragRef.current = null;
        if (!d) return;
        if (d.rafId !== null) {
          window.cancelAnimationFrame(d.rafId);
        }
        setIsDragging(false);

        if (d.didDrag) {
          const pos = resolveStepFromBoxes(d.boxes, d.pendingX, d.pendingY);
          if (pos) {
            const finalRange = normalizeSelectionRange(
              { barIndex: d.anchor.barIndex, stepInBar: d.anchor.stepInBar },
              pos,
            );
            onSelectionChangeRef.current(finalRange);
          }
        } else {
          onSelectCellRef.current(d.anchor, shiftHeld);
        }
        lastPointerUpAtRef.current = performance.now();
      };

      window.addEventListener('pointermove', onWindowMove, { passive: true });
      window.addEventListener('pointerup', onWindowUp);
      window.addEventListener('pointercancel', onWindowUp);
    },
    [],
  );

  const handleCellClick = useCallback((e: ReactMouseEvent<HTMLButtonElement>, cell: TabCursor) => {
    surfaceRef.current?.focus({ preventScroll: true });
    if (performance.now() - lastPointerUpAtRef.current < 80) return;
    onSelectCellRef.current(cell, e.shiftKey);
  }, []);

  const systems = useMemo(
    () => packBarsIntoFixedSystems(bars, containerWidthPx),
    [bars, containerWidthPx],
  );

  return (
    <div
      ref={surfaceRef}
      id={id}
      className={`${styles.canvasSurface} ${isDragging ? styles.canvasDragging : ''}`}
      style={{ '--string-count': tuning.stringCount } as CSSProperties}
      tabIndex={0}
      role="application"
      aria-label={`Interactive ${tuning.stringCount}-string guitar tablature editor. Click or drag across steps to select a group of notes; use arrow keys to move and type 0 to 24 for frets.`}
      onKeyDown={onKeyDown}
    >
      {systems.map((sys, sysIdx) => {
        const sysBars = sys.bars;
        const firstBar = sysBars[0];
        const firstBeats = firstBar?.beats ?? 4;

        return (
          <div key={firstBar?.index ?? sysIdx} className={styles.tabSystem}>
            {/* Left Clef */}
            <div
              className={`${styles.systemClef} ${sysIdx === 0 ? styles.systemClefFirst : ''}`}
              aria-hidden="true"
            >
              <div
                className={`${styles.clefTopSpacer} ${sys.hasArticulations ? styles.clefTopTall : ''}`}
              />
              <div className={styles.clefStaff}>
                <div className={styles.clefLinesBackdrop}>
                  {stringLabels.map((l, sIdx) => (
                    <div key={`${sIdx}-${l}`} className={styles.clefLine} />
                  ))}
                </div>
                {sysIdx === 0 ? (
                  <div className={styles.clefSignatureInner}>
                    <div className={`${styles.tabWordClef} mono-tabular`}>
                      <span>T</span>
                      <span>A</span>
                      <span>B</span>
                    </div>
                    <div className={styles.timeSigStack}>
                      <span>{firstBeats}</span>
                      <span>4</span>
                    </div>
                  </div>
                ) : (
                  <div className={styles.clefTuningStack}>
                    {stringLabels.map((l, sIdx) => (
                      <span key={`${sIdx}-${l}`} className={`${styles.clefStringLabel} mono-tabular`}>
                        {l}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className={styles.clefFooterSpacer} />
            </div>

            {/* Measures in System (fixed-size columns; extra width adds more bars per line instead of stretching notes) */}
            <div
              className={styles.systemMeasures}
              style={{ gridTemplateColumns: sys.gridTemplateColumns }}
            >
              {sysBars.map((bar) => {
                const isLastBar = bar.index === bars.length - 1;
                const isSelectedBar = cursor.barIndex === bar.index;
                const colGrid = { gridTemplateColumns: `repeat(${bar.stepsPerBar}, minmax(0, 1fr))` };
                const beatSteps = Math.max(1, Math.round(bar.stepsPerBar / (bar.beats ?? 4)));

                const pmSpans: Array<{ start: number; end: number }> = [];
                bar.columns.forEach((col, idx) => {
                  const isPm = col.isPalmMuted || col.notes.some((n) => n.technique === 'pm');
                  if (!isPm) return;
                  const last = pmSpans[pmSpans.length - 1];
                  if (last && idx === last.end + 1) last.end = idx;
                  else pmSpans.push({ start: idx, end: idx });
                });

                return (
                  <div
                    key={bar.index}
                    className={`${styles.measure} ${isLastBar ? styles.measureFinal : ''} ${
                      isSelectedBar ? styles.measureSelected : ''
                    }`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                    }}
                    onPointerUp={(e) => {
                      if (e.button === 2 || e.ctrlKey) {
                        e.preventDefault();
                        e.stopPropagation();
                        onBarContextMenu(bar.index, e.clientX, e.clientY);
                      }
                    }}
                  >
                    {/* Measure Meta + Clickable Custom Bar Label + Technique Row */}
                    <div
                      className={`${styles.measureMetaRow} ${sys.hasArticulations ? styles.measureMetaTall : ''}`}
                    >
                      <span className={`${styles.measureNum} mono-tabular`}>
                        {bar.barNumber ?? bar.index + 1}
                      </span>

                      {editingLabelBarIndex === bar.index ? (
                        <InlineBarLabelInput
                          key={`label-edit-${bar.index}`}
                          barNumber={bar.barNumber ?? bar.index + 1}
                          initialValue={bar.section ?? ''}
                          onCommit={(nextSection) => {
                            onCommitBarLabel(bar.index, nextSection);
                            surfaceRef.current?.focus({ preventScroll: true });
                          }}
                          onCancel={() => {
                            onCancelBarLabel();
                            surfaceRef.current?.focus({ preventScroll: true });
                          }}
                        />
                      ) : bar.section ? (
                        <button
                          type="button"
                          tabIndex={-1}
                          className={styles.measureSectionBtn}
                          onClick={() => onEditBarLabel(bar.index)}
                          title={`Edit Bar ${bar.barNumber ?? bar.index + 1} label`}
                        >
                          {bar.section}
                        </button>
                      ) : (
                        <button
                          type="button"
                          tabIndex={-1}
                          className={`${styles.addBarLabelBtn} ${isSelectedBar ? styles.addBarLabelVisible : ''}`}
                          onClick={() => onEditBarLabel(bar.index)}
                          title={`Add custom label to Bar ${bar.barNumber ?? bar.index + 1}`}
                        >
                          + label
                        </button>
                      )}

                      {bar.index > 0 && bar.beats !== bars[bar.index - 1]?.beats && (
                        <span className={`${styles.measureTimeBadge} mono-tabular`}>{bar.beats}/4</span>
                      )}

                      <div className={styles.artTrack} style={colGrid} aria-hidden="true">
                        {bar.columns.map((col) => {
                          const hasBend = col.notes.some((n) => n.technique === 'b');
                          const hasVib = col.notes.some((n) => n.technique === 'v');
                          const tech = col.notes.find(
                            (n) => n.technique === 'h' || n.technique === 'p' || n.technique === 's',
                          )?.technique;
                          return (
                            <span key={col.id} className={styles.artCell}>
                              {hasBend ? (
                                <svg className={styles.bendSvg} viewBox="0 -4 22 24">
                                  <path
                                    d="M4 18 Q13 18 14 4 M10 8 L14 3 L18 8"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.6"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                </svg>
                              ) : hasVib ? (
                                <span className={styles.artBadge}>~</span>
                              ) : tech ? (
                                <span className={`${styles.artBadge} mono-tabular`}>
                                  {tech.toUpperCase()}
                                </span>
                              ) : null}
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    {/* 6-Line Editable Staff */}
                    <div
                      className={styles.measureStaff}
                      data-bar-staff="true"
                      data-bar-idx={bar.index}
                      data-steps={bar.stepsPerBar}
                    >
                      {/* Beat guide, drag selection range & playhead lane overlay */}
                      <div className={styles.colOverlayGrid} style={colGrid} aria-hidden="true">
                        {bar.columns.map((col) => {
                          const isPlayingCol =
                            playCursor?.bar === bar.index && playCursor?.step === col.stepInBar;
                          const isBeatStart = col.stepInBar > 0 && col.stepInBar % beatSteps === 0;
                          const isInRange = isStepInSelection(bar.index, col.stepInBar, selection);
                          return (
                            <div
                              key={col.id}
                              className={[
                                styles.colLane,
                                isBeatStart ? styles.colBeatGuide : '',
                                isInRange ? styles.colSelected : '',
                                isPlayingCol ? styles.colPlaying : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                            />
                          );
                        })}
                      </div>

                      {/* Interactive String Rows (6, 7, or 8 strings) */}
                      {stringLabels.map((strLabel, sIdx) => (
                        <div key={`${sIdx}-${strLabel}`} className={styles.stringRow}>
                          <div className={styles.stringCells} style={colGrid}>
                            {bar.columns.map((col) => {
                              const note = col.notes.find((n) => n.stringIndex === sIdx);
                              const isCursor =
                                !selection &&
                                cursor.barIndex === bar.index &&
                                cursor.stepInBar === col.stepInBar &&
                                cursor.stringIndex === sIdx;
                              const isPlayingNote =
                                playCursor?.bar === bar.index &&
                                playCursor?.step === col.stepInBar &&
                                Boolean(note);

                              return (
                                <button
                                  key={`${col.id}-${sIdx}`}
                                  type="button"
                                  tabIndex={-1}
                                  className={[
                                    styles.cellBtn,
                                    'mono-tabular',
                                    isCursor ? styles.cellCursor : '',
                                    note ? styles.cellHasNote : '',
                                    note?.tied ? styles.cellTied : '',
                                    isPlayingNote ? styles.cellPlaying : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' ')}
                                  onPointerDown={(e) =>
                                    handleCellPointerDown(e, {
                                      barIndex: bar.index,
                                      stepInBar: col.stepInBar,
                                      stringIndex: sIdx,
                                    })
                                  }
                                  onClick={(e) =>
                                    handleCellClick(e, {
                                      barIndex: bar.index,
                                      stepInBar: col.stepInBar,
                                      stringIndex: sIdx,
                                    })
                                  }
                                  aria-label={`Bar ${bar.barNumber ?? bar.index + 1}, step ${col.stepInBar + 1}, string ${strLabel}${note ? `, fret ${note.fret}` : ', empty'}`}
                                >
                                  {note ? (
                                    <span className={styles.fretGlyph}>
                                      {note.tied ? `(${note.fret})` : note.fret}
                                    </span>
                                  ) : isCursor ? (
                                    <span className={styles.cursorDot}>·</span>
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Footer: Beamed Rhythm Stems + Palm Mute Rails */}
                    <div className={styles.measureFooter}>
                      <BuilderRhythmSvg
                        columns={bar.columns}
                        stepsPerBar={bar.stepsPerBar}
                        beats={bar.beats}
                      />
                      {pmSpans.length > 0 && (
                        <div className={styles.pmGrid} style={colGrid} aria-hidden="true">
                          {pmSpans.map((span) => (
                            <div
                              key={`${span.start}-${span.end}`}
                              className={`${styles.pmRail} mono-tabular`}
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
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
