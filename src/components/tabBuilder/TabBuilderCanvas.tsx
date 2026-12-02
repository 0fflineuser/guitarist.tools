import {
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
import type { TabBar } from '../../domain/tabModel';
import type { NoteMatchStatus } from '../../domain/tabMatcher';
import type { BarValidationResult } from '../../domain/tabValidation';
import {
  computeBarColumnGeometry,
  DEFAULT_SHEET_WIDTH_PX,
  packBarsIntoFixedSystems,
  resolveColumnIndexFromRatio,
} from '../../domain/tabSheetLayout';
import {
  isStepInSelection,
  normalizeSelectionRange,
  type TabCursor,
  type TabSelectionRange,
  type TabStepPos,
} from '../../domain/tabBuilder';
import { formatNoteFretGlyph } from '../../domain/tabArticulationGeometry';
import { TabArticulationOverlay } from '../tabs/TabArticulationOverlay';
import { TabRhythmSvg } from '../tabs/TabRhythmSvg';
import styles from './TabBuilder.module.css';

const DRAG_THRESHOLD_PX = 6;
const CANVAS_HORIZONTAL_PADDING_PX = 24;
const EDITOR_STAFF_ROW_HEIGHT_PX = 13.44; // matches --ed-row: 0.84rem
const EDITOR_STAFF_PADDING_X_PX = 2; // matches padding-inline: 0.12rem

interface CachedBarBox {
  barIndex: number;
  stepsPerBar: number;
  normalizedEdges: readonly number[];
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
  const stepInBar =
    best.normalizedEdges.length > 0
      ? resolveColumnIndexFromRatio(best.normalizedEdges, ratio)
      : Math.floor(ratio * best.stepsPerBar);
  return {
    barIndex: best.barIndex,
    stepInBar,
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

interface InlineBarTempoInputProps {
  barNumber: number;
  initialValue: number;
  onCommit: (nextBpm: number | undefined) => void;
  onCancel: () => void;
}

function InlineBarTempoInput({
  barNumber,
  initialValue,
  onCommit,
  onCancel,
}: InlineBarTempoInputProps) {
  const [draft, setDraft] = useState(String(initialValue));
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  const commitDraft = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      onCommit(undefined);
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed >= 30 && parsed <= 280) {
      onCommit(Math.round(parsed));
    } else {
      onCancel();
    }
  };

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      enterKeyHint="done"
      className={`${styles.inlineTempoInput} mono-tabular`}
      value={draft}
      placeholder="BPM"
      aria-label={`Bar ${barNumber} tempo BPM`}
      onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ''))}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          commitDraft();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelledRef.current = true;
          onCancel();
        }
      }}
      onBlur={() => {
        if (!cancelledRef.current) {
          commitDraft();
        }
      }}
    />
  );
}

interface TabBuilderCanvasProps {
  id: string;
  bars: readonly TabBar[];
  baseBpm: number;
  tuning?: GuitarTuningConfig;
  cursor: TabCursor;
  selection: TabSelectionRange | null;
  playCursor: { bar: number; step: number } | null;
  matchMap?: Readonly<Record<string, NoteMatchStatus>>;
  barValidations: readonly BarValidationResult[];
  editingLabelBarIndex: number | null;
  editingTempoBarIndex: number | null;
  onSelectCell: (next: TabCursor, extendSelection: boolean) => void;
  onSelectionChange: (range: TabSelectionRange | null) => void;
  onEditBarLabel: (barIndex: number) => void;
  onCommitBarLabel: (barIndex: number, section: string) => void;
  onCancelBarLabel: () => void;
  onEditBarTempo: (barIndex: number) => void;
  onCommitBarTempo: (barIndex: number, bpm: number | undefined) => void;
  onCancelBarTempo: () => void;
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
  baseBpm,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  cursor,
  selection,
  playCursor,
  matchMap,
  barValidations,
  editingLabelBarIndex,
  editingTempoBarIndex,
  onSelectCell,
  onSelectionChange,
  onEditBarLabel,
  onCommitBarLabel,
  onCancelBarLabel,
  onEditBarTempo,
  onCommitBarTempo,
  onCancelBarTempo,
  onBarContextMenu,
  onKeyDown,
}: TabBuilderCanvasProps) {
  const stringLabels = getTuningStringLabels(tuning);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const lastPointerUpAtRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const [containerWidthPx, setContainerWidthPx] = useState<number>(DEFAULT_SHEET_WIDTH_PX);

  // Measure available canvas content width so wider windows expand & pack more bars per line
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const updateWidth = (contentWidth: number) => {
      const inner = Math.floor(contentWidth);
      if (inner > 0) {
        setContainerWidthPx((prev) => (Math.abs(prev - inner) >= 4 ? inner : prev));
      }
    };
    updateWidth(el.clientWidth - CANVAS_HORIZONTAL_PADDING_PX);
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

  const barsRef = useRef(bars);
  const onSelectCellRef = useRef(onSelectCell);
  const onSelectionChangeRef = useRef(onSelectionChange);
  useEffect(() => {
    barsRef.current = bars;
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
      const barByIndex = new Map<number, TabBar>();
      for (const b of barsRef.current) {
        barByIndex.set(b.index, b);
      }
      const staffEls = surfaceRef.current?.querySelectorAll<HTMLElement>('[data-bar-staff]');
      staffEls?.forEach((el) => {
        const barIndex = Number(el.dataset.barIdx);
        const stepsPerBar = Number(el.dataset.steps);
        const rect = el.getBoundingClientRect();
        if (Number.isFinite(barIndex) && Number.isFinite(stepsPerBar) && rect.width > 0) {
          const barObj = barByIndex.get(barIndex);
          const normalizedEdges = barObj
            ? computeBarColumnGeometry(barObj.columns, rect.width).normalizedEdges
            : [];
          boxes.push({
            barIndex,
            stepsPerBar,
            normalizedEdges,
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

  // Gently auto-scroll active system row into view during playback on long multi-system tabs
  const activePlaySystemIdx = useMemo(() => {
    if (!playCursor) return -1;
    return systems.findIndex((sys) => sys.bars.some((b) => b.index === playCursor.bar));
  }, [playCursor, systems]);
  const lastScrolledSysRef = useRef(-1);
  const systemRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    if (activePlaySystemIdx < 0) {
      lastScrolledSysRef.current = -1;
      return;
    }
    if (activePlaySystemIdx === lastScrolledSysRef.current) return;
    lastScrolledSysRef.current = activePlaySystemIdx;
    const node = systemRefs.current.get(activePlaySystemIdx);
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (rect.top < 110 || rect.bottom > window.innerHeight - 40) {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activePlaySystemIdx]);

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
        const firstBeatType = firstBar?.beatType ?? 4;

        return (
          <div
            key={firstBar?.index ?? sysIdx}
            ref={(el) => {
              if (el) systemRefs.current.set(sysIdx, el);
              else systemRefs.current.delete(sysIdx);
            }}
            className={styles.tabSystem}
          >
            {/* Left Clef */}
            <div
              className={`${styles.systemClef} ${sysIdx === 0 ? styles.systemClefFirst : ''}`}
              aria-hidden="true"
            >
              <div className={styles.clefTopSpacer} />
              {sys.hasArticulations && <div className={styles.clefArtBand} />}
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
                      <span>{firstBeatType}</span>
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
              {sysBars.map((bar, barPosInSys) => {
                const globalPos = sys.startOffset + barPosInSys;
                const isLastBar = bar.index === bars.length - 1;
                const isSelectedBar = cursor.barIndex === bar.index;
                const validation = barValidations[globalPos];
                const isInvalidBar = validation ? !validation.isValid : false;
                const barWidthPx = sys.barWidths[barPosInSys] ?? 160;
                const staffInnerW = Math.max(40, barWidthPx - EDITOR_STAFF_PADDING_X_PX * 2);
                const colGrid = {
                  gridTemplateColumns: computeBarColumnGeometry(bar.columns, staffInnerW).gridTemplateColumns,
                };
                const beatSteps = Math.max(1, Math.round(bar.stepsPerBar / (bar.beats ?? 4)));

                const pmSpans: Array<{ start: number; end: number }> = [];
                const letRingSpans: Array<{ start: number; end: number }> = [];
                bar.columns.forEach((col, idx) => {
                  const isPm = col.isPalmMuted || col.notes.some((n) => n.technique === 'pm');
                  if (isPm) {
                    const last = pmSpans[pmSpans.length - 1];
                    if (last && idx === last.end + 1) last.end = idx;
                    else pmSpans.push({ start: idx, end: idx });
                  }
                  const isLetRing = col.notes.some((n) => n.letRing);
                  if (isLetRing) {
                    const last = letRingSpans[letRingSpans.length - 1];
                    if (last && idx === last.end + 1) last.end = idx;
                    else letRingSpans.push({ start: idx, end: idx });
                  }
                });
                const prevBar = bar.index > 0 ? bars[bar.index - 1] : undefined;
                const timeSigChanged =
                  bar.index > 0 &&
                  ((bar.beats ?? 4) !== (prevBar?.beats ?? 4) ||
                    (bar.beatType ?? 4) !== (prevBar?.beatType ?? 4));

                return (
                  <div
                    key={bar.index}
                    className={[
                      styles.measure,
                      isLastBar ? styles.measureFinal : '',
                      isSelectedBar ? styles.measureSelected : '',
                      isInvalidBar ? styles.measureInvalid : '',
                      bar.repeatStart ? styles.measureRepeatStart : '',
                      bar.repeatEnd ? styles.measureRepeatEnd : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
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
                    {/* Measure Meta + Clickable Custom Bar Label + Tempo Mark + Validation */}
                    <div className={styles.measureMetaRow}>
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

                      {editingTempoBarIndex === bar.index ? (
                        <InlineBarTempoInput
                          key={`tempo-edit-${bar.index}`}
                          barNumber={bar.barNumber ?? bar.index + 1}
                          initialValue={bar.bpm ?? baseBpm}
                          onCommit={(nextBpm) => {
                            onCommitBarTempo(bar.index, nextBpm);
                            surfaceRef.current?.focus({ preventScroll: true });
                          }}
                          onCancel={() => {
                            onCancelBarTempo();
                            surfaceRef.current?.focus({ preventScroll: true });
                          }}
                        />
                      ) : bar.bpm ? (
                        <button
                          type="button"
                          tabIndex={-1}
                          className={`${styles.measureTempoBtn} mono-tabular`}
                          onClick={() => onEditBarTempo(bar.index)}
                          title={`Tempo change: ♩=${bar.bpm} BPM (click to edit)`}
                        >
                          ♩={bar.bpm}
                        </button>
                      ) : null}

                      {timeSigChanged && (
                        <span className={`${styles.measureTimeBadge} mono-tabular`}>
                          {bar.beats ?? 4}/{bar.beatType ?? 4}
                        </span>
                      )}

                      {bar.volta && (
                        <span
                          className={`${styles.measureVoltaBracket} mono-tabular`}
                          title={`Alternate ending ${bar.volta}`}
                        >
                          {bar.volta}.
                        </span>
                      )}

                      {bar.repeatEnd && (
                        <span
                          className={`${styles.measureRepeatBadge} mono-tabular`}
                          title={`Repeat section ${bar.repeatEnd}×`}
                        >
                          {bar.repeatEnd}×
                        </span>
                      )}

                      {isInvalidBar && validation?.badgeLabel && (
                        <span
                          className={`${styles.measureErrorBadge} mono-tabular`}
                          title={validation.message ?? 'Measure exceeds beat capacity'}
                        >
                          {validation.badgeLabel}
                        </span>
                      )}
                    </div>

                    {sys.hasArticulations && <div className={styles.measureArtBand} aria-hidden="true" />}

                    {/* 6-Line Editable Staff */}
                    <div
                      className={styles.measureStaff}
                      data-bar-staff="true"
                      data-bar-idx={bar.index}
                      data-steps={bar.stepsPerBar}
                    >
                      <TabArticulationOverlay
                        bar={bar}
                        nextBarFirstCol={bars[sys.startOffset + barPosInSys + 1]?.columns[0]}
                        measureWidthPx={barWidthPx}
                        horizontalPaddingPx={EDITOR_STAFF_PADDING_X_PX}
                        rowHeightPx={EDITOR_STAFF_ROW_HEIGHT_PX}
                        stringCount={tuning.stringCount}
                        className={styles.articulationOverlaySvg}
                      />
                      {/* Beat guide, drag selection range, live match & playhead lane overlay */}
                      <div className={styles.colOverlayGrid} style={colGrid} aria-hidden="true">
                        {bar.columns.map((col) => {
                          const isPlayingCol =
                            playCursor?.bar === bar.index && playCursor?.step === col.stepInBar;
                          const isBeatStart = col.stepInBar > 0 && col.stepInBar % beatSteps === 0;
                          const isInRange = isStepInSelection(bar.index, col.stepInBar, selection);
                          const matchStatus = matchMap?.[col.id];
                          return (
                            <div
                              key={col.id}
                              className={[
                                styles.colLane,
                                isBeatStart ? styles.colBeatGuide : '',
                                isInRange ? styles.colSelected : '',
                                isPlayingCol ? styles.colPlaying : '',
                                matchStatus === 'hit' ? styles.colHit : '',
                                matchStatus === 'miss' ? styles.colMiss : '',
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
                              const matchStatus = note ? matchMap?.[col.id] : undefined;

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
                                    note?.ghost ? styles.cellGhost : '',
                                    note?.accent ? styles.cellAccent : '',
                                    isPlayingNote ? styles.cellPlaying : '',
                                    matchStatus === 'hit' ? styles.cellHit : '',
                                    matchStatus === 'miss' ? styles.cellMiss : '',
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
                                      {formatNoteFretGlyph(note)}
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
                      <TabRhythmSvg
                        columns={bar.columns}
                        stepsPerBar={bar.stepsPerBar}
                        beats={bar.beats}
                        measureWidthPx={barWidthPx}
                        horizontalPaddingPx={EDITOR_STAFF_PADDING_X_PX}
                        className={styles.rhythmSvg}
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
                      {letRingSpans.length > 0 && (
                        <div className={styles.pmGrid} style={colGrid} aria-hidden="true">
                          {letRingSpans.map((span) => (
                            <div
                              key={`lr-${span.start}-${span.end}`}
                              className={`${styles.letRingRail} mono-tabular`}
                              style={{ gridColumn: `${span.start + 1} / ${span.end + 2}` }}
                            >
                              <span>let ring</span>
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
