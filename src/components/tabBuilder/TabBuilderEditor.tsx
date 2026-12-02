import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { getEffectiveBpmAtBar, type TabBar } from '../../domain/tabModel';
import { validateTabBars } from '../../domain/tabValidation';
import { DEFAULT_GUITAR_TUNING_CONFIG, type GuitarTuningConfig } from '../../domain/tuning';
import {
  clearNoteAtCursor,
  clearRange,
  cloneMeasure,
  deleteMeasure,
  duplicateMeasure,
  DURATION_OPTIONS,
  insertMeasureAfter,
  moveCursor,
  normalizeSelectionRange,
  pasteMeasureAfter,
  replaceMeasureWithCopy,
  setBendSemitonesAtCursor,
  setDurationAtCursor,
  setDurationForRange,
  setFretAtCursor,
  stepsToDurationId,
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
  isPosInLoopRange,
  resolvePlayStartPos,
  TabPlaybackEngine,
  type TabLoopRange,
  type TabMetronomeConfig,
} from '../../audio/guitarSynth';
import { usePractice } from '../../state/store';
import { showAppToast } from '../ui/AppToast';
import { PedalboardModal } from '../tabs/PedalboardModal';
import { BarContextMenu, type BarContextMenuState } from './BarContextMenu';
import { TabBuilderToolbar } from './TabBuilderToolbar';
import { TabBuilderCanvas } from './TabBuilderCanvas';
import styles from './TabBuilder.module.css';

export interface TabBuilderEditorProps {
  bars: TabBar[];
  bpm: number;
  tuning?: GuitarTuningConfig;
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
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  onChangeBars,
  onChangeBpm,
}: TabBuilderEditorProps) {
  const { data, setPedalboard, setCountInEnabled } = usePractice();
  const canvasId = useId();
  const engineRef = useRef<TabPlaybackEngine | null>(null);

  const [cursor, setCursor] = useState<TabCursor>({ barIndex: 0, stepInBar: 0, stringIndex: 5 });
  const [selection, setSelection] = useState<TabSelectionRange | null>(null);
  const [editingLabelBarIndex, setEditingLabelBarIndex] = useState<number | null>(null);
  const [editingTempoBarIndex, setEditingTempoBarIndex] = useState<number | null>(null);
  const shiftAnchorRef = useRef<TabStepPos | null>(null);

  const [activeDuration, setActiveDuration] = useState<NoteDurationId>('1/8');
  const [volume, setVolume] = useState<number>(0.82);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [copiedBar, setCopiedBar] = useState<TabBar | null>(null);
  const [barMenuState, setBarMenuState] = useState<BarContextMenuState | null>(null);
  const barMenuSeqRef = useRef(0);
  const [metronome, setMetronome] = useState<TabMetronomeConfig>(() => ({
    ...DEFAULT_TAB_METRONOME,
    countInBeats: data.trackStudio.countInEnabled ? 4 : 0,
  }));
  const handleMetronomeChange = useCallback(
    (next: TabMetronomeConfig) => {
      setMetronome(next);
      const nextCountIn = next.countInBeats > 0;
      if (nextCountIn !== data.trackStudio.countInEnabled) {
        setCountInEnabled(nextCountIn);
      }
    },
    [data.trackStudio.countInEnabled, setCountInEnabled],
  );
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
  const safeString = Math.max(0, Math.min(tuning.stringCount - 1, cursor.stringIndex));
  const safeCursor = useMemo<TabCursor>(
    () => ({ barIndex: safeBarIdx, stepInBar: safeStep, stringIndex: safeString }),
    [safeBarIdx, safeStep, safeString],
  );

  // Clamp selection & pinned loop range safely if measures were deleted
  const safeSelection = useMemo<TabSelectionRange | null>(() => {
    if (!selection || bars.length === 0) return null;
    const maxBar = bars.length - 1;
    const startBar = Math.max(0, Math.min(maxBar, selection.startBar));
    const endBar = Math.max(startBar, Math.min(maxBar, selection.endBar));
    const startStep = Math.max(0, Math.min((bars[startBar]?.stepsPerBar ?? 16) - 1, selection.startStep));
    const endStep = Math.max(0, Math.min((bars[endBar]?.stepsPerBar ?? 16) - 1, selection.endStep));
    return { startBar, startStep, endBar, endStep };
  }, [bars, selection]);

  // Active loop region: any selected range loops directly when Loop is enabled
  const activeLoopRange = useMemo<TabLoopRange | null>(() => {
    if (!loopEnabled) return null;
    return safeSelection;
  }, [loopEnabled, safeSelection]);

  const selectionSummary = useMemo(
    () => (safeSelection ? summarizeSelection(bars, safeSelection) : null),
    [bars, safeSelection],
  );

  const activeCol = safeBar?.columns[safeCursor.stepInBar] ?? null;
  const activeNote =
    activeCol?.notes.find((n) => n.stringIndex === safeCursor.stringIndex) ?? null;

  const displayedDuration = useMemo<NoteDurationId>(() => {
    if (!safeBar) return activeDuration;
    const refNote = activeNote ?? activeCol?.notes[0] ?? null;
    if (refNote) return stepsToDurationId(refNote.durationSteps, safeBar);
    return activeDuration;
  }, [activeCol, activeDuration, activeNote, safeBar]);

  const activeTempoBarIndex = playCursor?.bar ?? safeCursor.barIndex;
  const effectiveBpm = useMemo(
    () => getEffectiveBpmAtBar(bars, bpm, activeTempoBarIndex),
    [activeTempoBarIndex, bars, bpm],
  );
  const hasAnyBarTempo = useMemo(
    () => bars.some((b) => typeof b.bpm === 'number' && b.bpm > 0),
    [bars],
  );

  const barValidation = useMemo(() => validateTabBars(bars), [bars]);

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
      volume,
      metronome,
      loopEnabled,
      loopRange: activeLoopRange,
    });
  }, [activeLoopRange, bars, bpm, data.pedalboard, loopEnabled, metronome, volume]);

  // When a loop region is updated while playing, jump cleanly into the loop if playhead is outside it
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !isPlaying || !loopEnabled || !activeLoopRange) return;
    engine.setLoop(true, activeLoopRange);
    if (playCursor && !isPosInLoopRange(playCursor, activeLoopRange)) {
      const loopStart = { bar: activeLoopRange.startBar, step: activeLoopRange.startStep };
      engine.start(loopStart);
    }
  }, [activeLoopRange, isPlaying, loopEnabled, playCursor]);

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
      setCountInStatus(null);
    } else {
      const resumePos = playCursor ?? { bar: safeCursor.barIndex, step: safeCursor.stepInBar };
      const startPos = resolvePlayStartPos(
        safeSelection ? { bar: safeSelection.startBar, step: safeSelection.startStep } : resumePos,
        loopEnabled,
        activeLoopRange,
      );
      setPlayCursor(startPos);
      engine.setLoop(loopEnabled, activeLoopRange);
      engine.start(startPos);
      setIsPlaying(true);
    }
  }, [activeLoopRange, isPlaying, loopEnabled, playCursor, safeCursor.barIndex, safeCursor.stepInBar, safeSelection]);

  const handleStop = useCallback(() => {
    engineRef.current?.stop();
    setIsPlaying(false);
    setPlayCursor(null);
    setCountInStatus(null);
    setCursor((prev) => ({ ...prev, barIndex: 0, stepInBar: 0 }));
  }, []);

  const handleDuplicateBarAt = useCallback(
    (barIndex: number) => {
      const next = duplicateMeasure(bars, barIndex);
      commitBars(next, `Duplicated bar ${barIndex + 1}`);
      setSelection(null);
      setCursor({
        barIndex: Math.min(next.length - 1, barIndex + 1),
        stepInBar: 0,
        stringIndex: safeCursor.stringIndex,
      });
    },
    [bars, commitBars, safeCursor.stringIndex],
  );

  const handleDeleteBarAt = useCallback(
    (barIndex: number) => {
      const previousBars = bars;
      const next = deleteMeasure(bars, barIndex);
      commitBars(next, `Deleted bar ${barIndex + 1}`);
      setSelection(null);
      setCursor((c) => ({
        ...c,
        barIndex: Math.max(0, Math.min(next.length - 1, barIndex >= next.length ? next.length - 1 : barIndex)),
        stepInBar: 0,
      }));
      showAppToast({
        tone: 'info',
        message: `Deleted bar ${barIndex + 1}`,
        action: {
          label: 'Undo',
          onClick: () => {
            onChangeBars(previousBars);
            setStatusMessage('Restored deleted bar');
          },
        },
      });
    },
    [bars, commitBars, onChangeBars],
  );

  const handleCopyBarAt = useCallback(
    (barIndex: number) => {
      const target = bars[barIndex];
      if (!target) return;
      setCopiedBar(cloneMeasure(target, false));
      setStatusMessage(`Copied bar ${barIndex + 1} to clipboard`);
      showAppToast({ tone: 'info', message: `Copied bar ${barIndex + 1}` });
    },
    [bars],
  );

  const handlePasteBarAfter = useCallback(
    (barIndex: number) => {
      if (!copiedBar) return;
      const next = pasteMeasureAfter(bars, barIndex, copiedBar);
      commitBars(next, `Pasted bar after bar ${barIndex + 1}`);
      setSelection(null);
      setCursor({
        barIndex: Math.min(next.length - 1, barIndex + 1),
        stepInBar: 0,
        stringIndex: safeCursor.stringIndex,
      });
    },
    [bars, commitBars, copiedBar, safeCursor.stringIndex],
  );

  const handleReplaceBarWithCopy = useCallback(
    (barIndex: number) => {
      if (!copiedBar) return;
      const next = replaceMeasureWithCopy(bars, barIndex, copiedBar);
      commitBars(next, `Replaced bar ${barIndex + 1} with copied bar`);
      setSelection(null);
    },
    [bars, commitBars, copiedBar],
  );

  const handleInsertBarAfter = useCallback(
    (barIndex: number) => {
      const next = insertMeasureAfter(bars, barIndex);
      commitBars(next, `Added bar ${barIndex + 2}`);
      setSelection(null);
      setCursor({
        barIndex: Math.min(next.length - 1, barIndex + 1),
        stepInBar: 0,
        stringIndex: safeCursor.stringIndex,
      });
    },
    [bars, commitBars, safeCursor.stringIndex],
  );

  const handleLoopBarAt = useCallback(
    (barIndex: number) => {
      const target = bars[barIndex];
      if (!target) return;
      setSelection({
        startBar: barIndex,
        startStep: 0,
        endBar: barIndex,
        endStep: Math.max(0, target.stepsPerBar - 1),
      });
      setLoopEnabled(true);
      setStatusMessage(`Looping bar ${barIndex + 1}`);
    },
    [bars],
  );

  const handleOpenBarContextMenu = useCallback(
    (barIndex: number, x: number, y: number) => {
      const bar = bars[barIndex];
      if (!bar) return;
      setCursor((c) => ({ ...c, barIndex }));
      barMenuSeqRef.current += 1;
      setBarMenuState({
        barIndex,
        barNumber: bar.barNumber ?? barIndex + 1,
        x,
        y,
        seq: barMenuSeqRef.current,
      });
    },
    [bars],
  );

  const applyFret = useCallback(
    (fret: number) => {
      setSelection(null);
      shiftAnchorRef.current = null;
      const next = setFretAtCursor(bars, safeCursor, fret, activeDuration, tuning);
      commitBars(next);
      const placed = next[safeCursor.barIndex]?.columns[safeCursor.stepInBar]?.notes.find(
        (n) => n.stringIndex === safeCursor.stringIndex,
      );
      if (placed) engineRef.current?.previewNote(placed);
    },
    [activeDuration, bars, commitBars, safeCursor, tuning],
  );

  const handleSelectDuration = useCallback(
    (dur: NoteDurationId) => {
      setActiveDuration(dur);
      if (safeSelection) {
        commitBars(setDurationForRange(bars, safeSelection, dur), `Set selected notes to ${dur}`);
        return;
      }
      if (activeCol && activeCol.notes.length > 0 && safeBar) {
        const prevSteps = safeBar.stepsPerBar;
        const nextBars = setDurationAtCursor(bars, safeCursor, dur);
        const nextBarSteps = nextBars[safeCursor.barIndex]?.stepsPerBar ?? prevSteps;
        if (nextBarSteps !== prevSteps) {
          setCursor((c) => ({
            ...c,
            stepInBar: Math.min(
              nextBarSteps - 1,
              Math.round((c.stepInBar * nextBarSteps) / Math.max(1, prevSteps)),
            ),
          }));
        }
        commitBars(nextBars, `Set duration ${dur}`);
      }
    },
    [activeCol, bars, commitBars, safeBar, safeCursor, safeSelection],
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

  const handleSetBendSemitones = useCallback(
    (semitones: number) => {
      commitBars(setBendSemitonesAtCursor(bars, safeCursor, semitones), `Set bend pitch`);
    },
    [bars, commitBars, safeCursor],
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
    setEditingLabelBarIndex(barIndex);
  }, []);

  const handleCommitBarLabel = useCallback(
    (barIndex: number, section: string) => {
      setEditingLabelBarIndex(null);
      if ((bars[barIndex]?.section ?? '') !== section) {
        commitBars(updateMeasureMeta(bars, barIndex, { section }), `Updated bar ${barIndex + 1} label`);
      }
    },
    [bars, commitBars],
  );

  const handleCancelBarLabel = useCallback(() => {
    setEditingLabelBarIndex(null);
  }, []);

  const handleEditBarTempo = useCallback((barIndex: number) => {
    setSelection(null);
    shiftAnchorRef.current = null;
    setEditingLabelBarIndex(null);
    setCursor((c) => ({ ...c, barIndex, stepInBar: 0 }));
    setEditingTempoBarIndex(barIndex);
  }, []);

  const handleCommitBarTempo = useCallback(
    (barIndex: number, nextBpm: number | undefined) => {
      setEditingTempoBarIndex(null);
      if (bars[barIndex]?.bpm !== nextBpm) {
        commitBars(
          updateMeasureMeta(bars, barIndex, { bpm: nextBpm }),
          nextBpm ? `Set Bar ${barIndex + 1} tempo to ${nextBpm} BPM` : `Cleared Bar ${barIndex + 1} tempo change`,
        );
      }
    },
    [bars, commitBars],
  );

  const handleCancelBarTempo = useCallback(() => {
    setEditingTempoBarIndex(null);
  }, []);

  const handleChangeToolbarBpm = useCallback(
    (nextBpm: number) => {
      const targetBar = bars[activeTempoBarIndex];
      // If the active bar sits inside a song with explicit bar-level tempos (e.g. Run to the Hills),
      // update the nearest active tempo mark so the change applies cleanly right here!
      if (targetBar && hasAnyBarTempo) {
        let tempoOwnerIdx = -1;
        for (let i = activeTempoBarIndex; i >= 0; i -= 1) {
          if (typeof bars[i]?.bpm === 'number' && bars[i]!.bpm! > 0) {
            tempoOwnerIdx = i;
            break;
          }
        }
        if (tempoOwnerIdx >= 0) {
          commitBars(updateMeasureMeta(bars, tempoOwnerIdx, { bpm: nextBpm }), `Set tempo to ${nextBpm} BPM`);
          if (tempoOwnerIdx === 0 && bars.filter((b) => typeof b.bpm === 'number').length === 1) {
            onChangeBpm(nextBpm);
          }
          return;
        }
      }
      onChangeBpm(nextBpm);
    },
    [activeTempoBarIndex, bars, commitBars, hasAnyBarTempo, onChangeBpm],
  );

  const handleJumpToInvalidBar = useCallback(() => {
    const first = barValidation.invalidBars[0];
    if (!first) return;
    setSelection(null);
    setCursor((c) => ({ ...c, barIndex: first.barIndex, stepInBar: 0 }));
  }, [barValidation.invalidBars]);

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
        const nextCursor = moveCursor(bars, safeCursor, delta, 0, tuning.stringCount);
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
        setCursor((c) => moveCursor(bars, c, 0, key === 'ArrowUp' ? -1 : 1, tuning.stringCount));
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
      tuning.stringCount,
    ],
  );

  return (
    <div className={styles.editor}>
      <TabBuilderToolbar
        isPlaying={isPlaying}
        canStop={isPlaying || playCursor !== null || countInStatus !== null || safeCursor.barIndex > 0 || safeCursor.stepInBar > 0}
        loopEnabled={loopEnabled}
        metronome={metronome}
        countInStatus={countInStatus}
        bpm={effectiveBpm}
        isBarTempoOverride={hasAnyBarTempo}
        volume={volume}
        invalidBarCount={barValidation.invalidBars.length}
        activeDuration={displayedDuration}
        activeNote={activeNote}
        activeColumnPm={Boolean(activeCol?.isPalmMuted)}
        activeBar={safeBar}
        selection={safeSelection}
        selectionSummary={selectionSummary}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        canvasId={canvasId}
        onTogglePlay={handleTogglePlay}
        onStop={handleStop}
        onToggleLoop={() => setLoopEnabled((v) => !v)}
        onChangeMetronome={handleMetronomeChange}
        onChangeBpm={handleChangeToolbarBpm}
        onChangeVolume={setVolume}
        onJumpToInvalidBar={handleJumpToInvalidBar}
        onChangeTimeSig={(beats) =>
          commitBars(updateMeasureMeta(bars, safeCursor.barIndex, { beats }), `Set time signature ${beats}/4`)
        }
        onOpenPedalboard={() => setPedalboardOpen(true)}
        onSelectDuration={handleSelectDuration}
        onToggleTechnique={handleToggleTechnique}
        onSetBendSemitones={handleSetBendSemitones}
        onToggleTie={handleToggleTie}
        onClearSelectionOrNote={handleClearSelectionOrNote}
        onDismissSelection={() => {
          setSelection(null);
          shiftAnchorRef.current = null;
        }}
        onUndo={handleUndo}
        onRedo={handleRedo}
      />

      <TabBuilderCanvas
        id={canvasId}
        bars={bars}
        baseBpm={bpm}
        tuning={tuning}
        cursor={safeCursor}
        selection={safeSelection}
        playCursor={playCursor}
        barValidations={barValidation.byIndex}
        editingLabelBarIndex={editingLabelBarIndex}
        editingTempoBarIndex={editingTempoBarIndex}
        onSelectCell={handleSelectCell}
        onSelectionChange={setSelection}
        onEditBarLabel={handleEditBarLabel}
        onCommitBarLabel={handleCommitBarLabel}
        onCancelBarLabel={handleCancelBarLabel}
        onEditBarTempo={handleEditBarTempo}
        onCommitBarTempo={handleCommitBarTempo}
        onCancelBarTempo={handleCancelBarTempo}
        onBarContextMenu={handleOpenBarContextMenu}
        onKeyDown={handleCanvasKeyDown}
      />

      <BarContextMenu
        menuState={barMenuState}
        canPaste={copiedBar !== null}
        canDelete={bars.length > 1}
        onClose={() => setBarMenuState(null)}
        onInsertAfter={handleInsertBarAfter}
        onDuplicate={handleDuplicateBarAt}
        onCopy={handleCopyBarAt}
        onPasteAfter={handlePasteBarAfter}
        onReplaceWithCopy={handleReplaceBarWithCopy}
        onLoopBar={handleLoopBarAt}
        onEditLabel={handleEditBarLabel}
        onEditTempo={handleEditBarTempo}
        onDelete={handleDeleteBarAt}
      />

      <div className={styles.shortcutStrip}>
        <span>
          <kbd>Right-Click Bar</kbd> Insert / Duplicate / Copy / Delete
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
