import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { TabBar } from '../../domain/tabModel';
import {
  clearNoteAtCursor,
  clearRange,
  deleteMeasure,
  duplicateMeasure,
  DURATION_OPTIONS,
  insertMeasureAfter,
  moveCursor,
  normalizeSelectionRange,
  setDurationAtCursor,
  setDurationForRange,
  setFretAtCursor,
  summarizeSelection,
  toggleTechniqueAtCursor,
  toggleTechniqueForRange,
  toggleTieAtCursor,
  toggleTieForRange,
  updateMeasureMeta,
  type NoteDurationId,
  type TabCursor,
  type TabSelectionRange,
  type TabStepPos,
  type TabTechniqueId,
} from '../../domain/tabBuilder';
import {
  DEFAULT_TAB_METRONOME,
  TabPlaybackEngine,
  type TabMetronomeConfig,
} from '../../audio/guitarSynth';
import { usePractice } from '../../state/store';
import { PedalboardModal } from '../tabs/PedalboardModal';
import { TabBuilderToolbar } from './TabBuilderToolbar';
import { TabBuilderCanvas } from './TabBuilderCanvas';
import styles from './TabBuilder.module.css';

export interface TabBuilderEditorProps {
  bars: TabBar[];
  bpm: number;
  compact?: boolean;
  onChangeBars: (nextBars: TabBar[]) => void;
  onChangeBpm: (nextBpm: number) => void;
}

const MAX_HISTORY = 60;
const DIGIT_BUFFER_MS = 480;

/**
 * Full Guitar-Pro-inspired interactive Tab Builder combining engraved 6-line keyboard/click
 * composition, zero-lag drag range selection for batch edits (durations, palm mute, techniques),
 * custom bar labels, undo/redo, and real 48 kHz dry DI + dual-mono stereo NAM playback.
 */
export function TabBuilderEditor({
  bars,
  bpm,
  onChangeBars,
  onChangeBpm,
}: TabBuilderEditorProps) {
  const { data, setPedalboard } = usePractice();
  const canvasId = useId();
  const engineRef = useRef<TabPlaybackEngine | null>(null);
  const sectionInputRef = useRef<HTMLInputElement | null>(null);

  const [cursor, setCursor] = useState<TabCursor>({ barIndex: 0, stepInBar: 0, stringIndex: 5 });
  const [selection, setSelection] = useState<TabSelectionRange | null>(null);
  const shiftAnchorRef = useRef<TabStepPos | null>(null);

  const [activeDuration, setActiveDuration] = useState<NoteDurationId>('1/8');
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [metronome, setMetronome] = useState<TabMetronomeConfig>({ ...DEFAULT_TAB_METRONOME });
  const [countInStatus, setCountInStatus] = useState<{ beat: number; total: number } | null>(null);
  const [playCursor, setPlayCursor] = useState<{ bar: number; step: number } | null>(null);
  const [pedalboardOpen, setPedalboardOpen] = useState(false);
  const [namStatus, setNamStatus] = useState<{
    state: 'idle' | 'loading' | 'ready' | 'error';
    message?: string;
  }>({ state: 'idle' });
  const [statusMessage, setStatusMessage] = useState('');

  const [undoStack, setUndoStack] = useState<TabBar[][]>([]);
  const [redoStack, setRedoStack] = useState<TabBar[][]>([]);
  const digitBufRef = useRef<{ digit: number; atMs: number; key: string } | null>(null);

  const safeBarIdx = Math.max(0, Math.min(bars.length - 1, cursor.barIndex));
  const safeBar = bars[safeBarIdx] ?? null;
  const safeStep = safeBar ? Math.max(0, Math.min(safeBar.stepsPerBar - 1, cursor.stepInBar)) : 0;
  const safeString = Math.max(0, Math.min(5, cursor.stringIndex));
  const safeCursor = useMemo<TabCursor>(
    () => ({ barIndex: safeBarIdx, stepInBar: safeStep, stringIndex: safeString }),
    [safeBarIdx, safeStep, safeString],
  );

  // Clamp selection safely if measures were deleted
  const safeSelection = useMemo<TabSelectionRange | null>(() => {
    if (!selection || bars.length === 0) return null;
    const maxBar = bars.length - 1;
    const startBar = Math.max(0, Math.min(maxBar, selection.startBar));
    const endBar = Math.max(startBar, Math.min(maxBar, selection.endBar));
    const startStep = Math.max(0, Math.min((bars[startBar]?.stepsPerBar ?? 16) - 1, selection.startStep));
    const endStep = Math.max(0, Math.min((bars[endBar]?.stepsPerBar ?? 16) - 1, selection.endStep));
    return { startBar, startStep, endBar, endStep };
  }, [bars, selection]);

  const selectionSummary = useMemo(
    () => (safeSelection ? summarizeSelection(bars, safeSelection) : null),
    [bars, safeSelection],
  );

  const activeCol = safeBar?.columns[safeCursor.stepInBar] ?? null;
  const activeNote =
    activeCol?.notes.find((n) => n.stringIndex === safeCursor.stringIndex) ?? null;

  useEffect(() => {
    const engine = new TabPlaybackEngine();
    engine.onCursor = (bar, step) => setPlayCursor({ bar, step });
    engine.onCountInBeat = (beat, total) => {
      setCountInStatus(beat !== null ? { beat, total } : null);
    };
    engine.onEnded = () => {
      setIsPlaying(false);
      setPlayCursor(null);
      setCountInStatus(null);
    };
    engine.onNamStatus = setNamStatus;
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.configure({
      bars,
      baseBpm: bpm,
      speedRatio: 1.0,
      pedalboard: data.pedalboard,
      volume: 0.82,
      metronome,
      loopEnabled,
      loopRange: null,
    });
  }, [bars, bpm, data.pedalboard, loopEnabled, metronome]);

  const commitBars = useCallback(
    (nextBars: TabBar[], announcement?: string) => {
      setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), bars]);
      setRedoStack([]);
      onChangeBars(nextBars);
      if (announcement) setStatusMessage(announcement);
    },
    [bars, onChangeBars],
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1]!;
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r.slice(-(MAX_HISTORY - 1)), bars]);
    onChangeBars(prev);
    setStatusMessage('Undid last change');
  }, [bars, onChangeBars, undoStack]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1]!;
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), bars]);
    onChangeBars(next);
    setStatusMessage('Redid change');
  }, [bars, onChangeBars, redoStack]);

  const handleTogglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (isPlaying) {
      engine.stop();
      setIsPlaying(false);
      setPlayCursor(null);
    } else {
      const startPos = safeSelection
        ? { bar: safeSelection.startBar, step: safeSelection.startStep }
        : { bar: safeCursor.barIndex, step: safeCursor.stepInBar };
      engine.setLoop(loopEnabled, null);
      engine.start(startPos);
      setIsPlaying(true);
    }
  }, [isPlaying, loopEnabled, safeCursor.barIndex, safeCursor.stepInBar, safeSelection]);

  const applyFret = useCallback(
    (fret: number) => {
      setSelection(null);
      shiftAnchorRef.current = null;
      const next = setFretAtCursor(bars, safeCursor, fret, activeDuration);
      commitBars(next);
      const placed = next[safeCursor.barIndex]?.columns[safeCursor.stepInBar]?.notes.find(
        (n) => n.stringIndex === safeCursor.stringIndex,
      );
      if (placed) engineRef.current?.previewNote(placed);
    },
    [activeDuration, bars, commitBars, safeCursor],
  );

  const handleSelectDuration = useCallback(
    (dur: NoteDurationId) => {
      setActiveDuration(dur);
      if (safeSelection) {
        commitBars(setDurationForRange(bars, safeSelection, dur), `Set selected notes to ${dur}`);
        return;
      }
      if (activeCol && activeCol.notes.length > 0) {
        commitBars(setDurationAtCursor(bars, safeCursor, dur), `Set duration ${dur}`);
      }
    },
    [activeCol, bars, commitBars, safeCursor, safeSelection],
  );

  const handleToggleTechnique = useCallback(
    (tech: TabTechniqueId) => {
      if (safeSelection) {
        commitBars(
          toggleTechniqueForRange(bars, safeSelection, tech),
          `Applied ${tech.toUpperCase()} to selection`,
        );
        return;
      }
      commitBars(toggleTechniqueAtCursor(bars, safeCursor, tech), `Toggled ${tech.toUpperCase()}`);
    },
    [bars, commitBars, safeCursor, safeSelection],
  );

  const handleToggleTie = useCallback(() => {
    if (safeSelection) {
      commitBars(toggleTieForRange(bars, safeSelection), 'Toggled tie across selection');
      return;
    }
    commitBars(toggleTieAtCursor(bars, safeCursor), 'Toggled tied sustain');
  }, [bars, commitBars, safeCursor, safeSelection]);

  const handleClearSelectionOrNote = useCallback(() => {
    digitBufRef.current = null;
    if (safeSelection) {
      commitBars(clearRange(bars, safeSelection), 'Cleared selected notes');
      return;
    }
    commitBars(clearNoteAtCursor(bars, safeCursor), 'Cleared note');
  }, [bars, commitBars, safeCursor, safeSelection]);

  const handleSelectCell = useCallback(
    (next: TabCursor, extendSelection: boolean) => {
      digitBufRef.current = null;
      if (extendSelection) {
        const anchor = shiftAnchorRef.current ?? {
          barIndex: safeCursor.barIndex,
          stepInBar: safeCursor.stepInBar,
        };
        shiftAnchorRef.current = anchor;
        setSelection(normalizeSelectionRange(anchor, { barIndex: next.barIndex, stepInBar: next.stepInBar }));
        setCursor(next);
        return;
      }
      setSelection(null);
      shiftAnchorRef.current = null;
      setCursor(next);
    },
    [safeCursor.barIndex, safeCursor.stepInBar],
  );

  const handleEditBarLabel = useCallback((barIndex: number) => {
    setSelection(null);
    shiftAnchorRef.current = null;
    setCursor((c) => ({ ...c, barIndex, stepInBar: 0 }));
    window.requestAnimationFrame(() => {
      sectionInputRef.current?.focus();
      sectionInputRef.current?.select();
    });
  }, []);

  const handleCanvasKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      const key = e.key;
      const mod = e.metaKey || e.ctrlKey;

      if (mod && key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if (key === 'Escape' && safeSelection) {
        e.preventDefault();
        setSelection(null);
        shiftAnchorRef.current = null;
        return;
      }

      if (key === ' ') {
        e.preventDefault();
        handleTogglePlay();
        return;
      }

      if (key === 'ArrowRight' || key === 'ArrowLeft') {
        e.preventDefault();
        digitBufRef.current = null;
        const delta = key === 'ArrowRight' ? 1 : -1;
        const nextCursor = moveCursor(bars, safeCursor, delta, 0);
        if (e.shiftKey) {
          const anchor = shiftAnchorRef.current ?? {
            barIndex: safeCursor.barIndex,
            stepInBar: safeCursor.stepInBar,
          };
          shiftAnchorRef.current = anchor;
          setSelection(
            normalizeSelectionRange(anchor, {
              barIndex: nextCursor.barIndex,
              stepInBar: nextCursor.stepInBar,
            }),
          );
        } else {
          setSelection(null);
          shiftAnchorRef.current = null;
        }
        setCursor(nextCursor);
        return;
      }

      if (key === 'ArrowUp' || key === 'ArrowDown') {
        e.preventDefault();
        digitBufRef.current = null;
        setSelection(null);
        shiftAnchorRef.current = null;
        setCursor((c) => moveCursor(bars, c, 0, key === 'ArrowUp' ? -1 : 1));
        return;
      }

      if (key === 'Tab') {
        e.preventDefault();
        digitBufRef.current = null;
        setSelection(null);
        shiftAnchorRef.current = null;
        const delta = e.shiftKey ? -1 : 1;
        setCursor((c) => ({
          ...c,
          barIndex: Math.max(0, Math.min(bars.length - 1, c.barIndex + delta)),
          stepInBar: 0,
        }));
        return;
      }

      if (/^[0-9]$/.test(key)) {
        e.preventDefault();
        const digit = Number(key);
        const now = Date.now();
        const posKey = `${safeCursor.barIndex}:${safeCursor.stepInBar}:${safeCursor.stringIndex}`;
        const prev = digitBufRef.current;
        let finalFret = digit;
        if (prev && prev.key === posKey && now - prev.atMs <= DIGIT_BUFFER_MS) {
          const combined = prev.digit * 10 + digit;
          if (combined <= 24) {
            finalFret = combined;
            digitBufRef.current = null;
          } else {
            digitBufRef.current = { digit, atMs: now, key: posKey };
          }
        } else {
          digitBufRef.current = { digit, atMs: now, key: posKey };
        }
        applyFret(finalFret);
        return;
      }

      if (key === 'Backspace' || key === 'Delete') {
        e.preventDefault();
        handleClearSelectionOrNote();
        return;
      }

      const lower = key.toLowerCase();
      const techMap: Record<string, TabTechniqueId> = {
        h: 'h',
        p: 'p',
        b: 'b',
        s: 's',
        v: 'v',
        m: 'pm',
      };
      if (techMap[lower]) {
        e.preventDefault();
        handleToggleTechnique(techMap[lower]!);
        return;
      }
      if (lower === 't') {
        e.preventDefault();
        handleToggleTie();
        return;
      }
      if (key === '+' || key === '=' || key === '-') {
        e.preventDefault();
        const idx = DURATION_OPTIONS.findIndex((d) => d.id === activeDuration);
        const nextIdx = Math.max(
          0,
          Math.min(DURATION_OPTIONS.length - 1, idx + (key === '-' ? -1 : 1)),
        );
        handleSelectDuration(DURATION_OPTIONS[nextIdx]!.id);
      }
    },
    [
      activeDuration,
      applyFret,
      bars,
      handleClearSelectionOrNote,
      handleRedo,
      handleSelectDuration,
      handleTogglePlay,
      handleToggleTechnique,
      handleToggleTie,
      handleUndo,
      safeCursor,
      safeSelection,
    ],
  );

  return (
    <div className={styles.editor}>
      <TabBuilderToolbar
        isPlaying={isPlaying}
        loopEnabled={loopEnabled}
        metronome={metronome}
        countInStatus={countInStatus}
        bpm={bpm}
        activeDuration={activeDuration}
        activeNote={activeNote}
        activeColumnPm={Boolean(activeCol?.isPalmMuted)}
        activeBar={safeBar}
        selection={safeSelection}
        selectionSummary={selectionSummary}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        canvasId={canvasId}
        sectionInputRef={sectionInputRef}
        onTogglePlay={handleTogglePlay}
        onToggleLoop={() => setLoopEnabled((v) => !v)}
        onChangeMetronome={setMetronome}
        onChangeBpm={onChangeBpm}
        onOpenPedalboard={() => setPedalboardOpen(true)}
        onSelectDuration={handleSelectDuration}
        onToggleTechnique={handleToggleTechnique}
        onToggleTie={handleToggleTie}
        onClearSelectionOrNote={handleClearSelectionOrNote}
        onDismissSelection={() => {
          setSelection(null);
          shiftAnchorRef.current = null;
        }}
        onAddMeasure={() => {
          const next = insertMeasureAfter(bars, safeCursor.barIndex);
          commitBars(next, `Added bar ${safeCursor.barIndex + 2}`);
          setSelection(null);
          setCursor({
            barIndex: safeCursor.barIndex + 1,
            stepInBar: 0,
            stringIndex: safeCursor.stringIndex,
          });
        }}
        onDuplicateMeasure={() => {
          const next = duplicateMeasure(bars, safeCursor.barIndex);
          commitBars(next, `Duplicated bar ${safeCursor.barIndex + 1}`);
          setSelection(null);
          setCursor({
            barIndex: safeCursor.barIndex + 1,
            stepInBar: 0,
            stringIndex: safeCursor.stringIndex,
          });
        }}
        onDeleteMeasure={() => {
          const next = deleteMeasure(bars, safeCursor.barIndex);
          commitBars(next, `Deleted bar ${safeCursor.barIndex + 1}`);
          setSelection(null);
          setCursor((c) => ({
            ...c,
            barIndex: Math.max(0, Math.min(next.length - 1, c.barIndex)),
            stepInBar: 0,
          }));
        }}
        onChangeTimeSig={(beats) =>
          commitBars(updateMeasureMeta(bars, safeCursor.barIndex, { beats }), `Set time signature ${beats}/4`)
        }
        onChangeGrid={(stepsPerBeat) =>
          commitBars(
            updateMeasureMeta(bars, safeCursor.barIndex, { stepsPerBeat }),
            `Set ${stepsPerBeat === 4 ? '16th' : '8th'} grid`,
          )
        }
        onChangeSection={(section) =>
          onChangeBars(updateMeasureMeta(bars, safeCursor.barIndex, { section }))
        }
        onUndo={handleUndo}
        onRedo={handleRedo}
      />

      <TabBuilderCanvas
        id={canvasId}
        bars={bars}
        cursor={safeCursor}
        selection={safeSelection}
        playCursor={playCursor}
        barsPerSystem={2}
        onSelectCell={handleSelectCell}
        onSelectionChange={setSelection}
        onEditBarLabel={handleEditBarLabel}
        onKeyDown={handleCanvasKeyDown}
      />

      <div className={styles.shortcutStrip}>
        <span>
          <kbd>Drag</kbd> / <kbd>⇧←→</kbd> Select group
        </span>
        <span>
          <kbd>↑↓←→</kbd> Move
        </span>
        <span>
          <kbd>0</kbd>–<kbd>24</kbd> Fret
        </span>
        <span>
          <kbd>H</kbd>/<kbd>P</kbd>/<kbd>B</kbd>/<kbd>S</kbd>/<kbd>V</kbd>/<kbd>M</kbd> Techniques
        </span>
        <span>
          <kbd>T</kbd> Tie
        </span>
        <span>
          <kbd>Space</kbd> Play
        </span>
        <span>
          <kbd>⌘Z</kbd> Undo
        </span>
      </div>

      <p role="status" className="sr-only">
        {statusMessage}
      </p>

      <PedalboardModal
        open={pedalboardOpen}
        board={data.pedalboard}
        namStatus={namStatus}
        onChange={setPedalboard}
        onAuditionClean={() => engineRef.current?.auditionCleanChord()}
        onAuditionRiff={() => engineRef.current?.auditionMetalRiff()}
        onClose={() => setPedalboardOpen(false)}
      />
    </div>
  );
}
