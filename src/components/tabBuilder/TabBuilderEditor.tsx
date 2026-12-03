import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { getEffectiveBpmAtBar, type BendStyle, type HarmonicKind, type TabBar } from '../../domain/tabModel';
import { TabMatchSession, type NoteMatchStatus } from '../../domain/tabMatcher';
import { validateTabBars } from '../../domain/tabValidation';
import { DEFAULT_GUITAR_TUNING_CONFIG, type GuitarTuningConfig } from '../../domain/tuning';
import {
  clearNoteAtCursor,
  clearRange,
  cloneMeasure,
  deleteMeasure,
  duplicateMeasure,
  DURATION_OPTIONS,
  durationIdToSteps,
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
  advanceCursorSteps,
  copyStepsToClipboard,
  cycleBarVolta,
  findBestTabPositionForMidi,
  pasteClipboardAtCursor,
  setBendStyleAtCursor,
  shiftNoteStringKeepPitch,
  toggleAccent,
  toggleBarRepeat,
  toggleDeadNoteAtCursor,
  toggleDottedNotes,
  toggleGhostNote,
  toggleHarmonic,
  toggleLetRing,
  toggleTripletNotes,
  transposeNotes,
  type TabNoteClipboard,
} from '../../domain/tabAuthoringOps';
import {
  DEFAULT_TAB_METRONOME,
  isPosInLoopRange,
  resolvePlayStartPos,
  TabPlaybackEngine,
  type TabLoopRange,
  type TabMetronomeConfig,
} from '../../audio/guitarSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useLivePitch } from '../../state/useLivePitch';
import { usePractice } from '../../state/store';
import { showAppToast } from '../ui/AppToast';
import { PedalboardModal } from '../tabs/PedalboardModal';
import { BarContextMenu, type BarContextMenuState } from './BarContextMenu';
import { TabBuilderToolbar, type TabSectionAnchor } from './TabBuilderToolbar';
import { TabBuilderCanvas } from './TabBuilderCanvas';
import { TabShortcutsModal } from './TabShortcutsModal';
import styles from './TabBuilder.module.css';

export interface TabBuilderEditorProps {
  bars: TabBar[];
  backingTracks?: Array<{ bars: TabBar[]; volume: number }>;
  activeTrackMuted?: boolean;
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
  backingTracks,
  activeTrackMuted = false,
  bpm,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  onChangeBars,
  onChangeBpm,
}: TabBuilderEditorProps) {
  const { data, setPedalboard, setCountInEnabled, updateExercisePrefs } = usePractice();
  const tabPrefs = data.exercisePrefs.tabPlayer;
  const { inputShortLabel } = getRuntimeCapabilities();
  const canvasId = useId();
  const engineRef = useRef<TabPlaybackEngine | null>(null);

  const [cursor, setCursor] = useState<TabCursor>({ barIndex: 0, stepInBar: 0, stringIndex: 5 });
  const [selection, setSelection] = useState<TabSelectionRange | null>(null);
  const [editingLabelBarIndex, setEditingLabelBarIndex] = useState<number | null>(null);
  const [editingTempoBarIndex, setEditingTempoBarIndex] = useState<number | null>(null);
  const shiftAnchorRef = useRef<TabStepPos | null>(null);
  const autoAdvanceTimerRef = useRef<number | null>(null);

  const [activeDuration, setActiveDuration] = useState<NoteDurationId>('1/8');
  const [speedRatio, setSpeedRatio] = useState<number>(tabPrefs.speedRatio);
  const [volume, setVolume] = useState<number>(tabPrefs.playbackVolume);
  const [autoAdvance, setAutoAdvance] = useState<boolean>(false);
  const [guitarInputEnabled, setGuitarInputEnabled] = useState<boolean>(false);
  const [matchEnabled, setMatchEnabled] = useState<boolean>(false);
  const [matchMap, setMatchMap] = useState<Record<string, NoteMatchStatus>>({});
  const [loopPass, setLoopPass] = useState<number>(1);
  const matchSessionRef = useRef(new TabMatchSession());
  const matchEnabledRef = useRef(false);
  const recentMatchMidiRef = useRef<{ midi: number; atMs: number } | null>(null);
  useEffect(() => {
    matchEnabledRef.current = matchEnabled;
  }, [matchEnabled]);

  const resetMatchingState = useCallback(() => {
    matchSessionRef.current.reset();
    setMatchMap({});
    setLoopPass(1);
  }, []);
  const [noteClipboard, setNoteClipboard] = useState<TabNoteClipboard | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [copiedBar, setCopiedBar] = useState<TabBar | null>(null);
  const [barMenuState, setBarMenuState] = useState<BarContextMenuState | null>(null);
  const barMenuSeqRef = useRef(0);
  const [metronome, setMetronome] = useState<TabMetronomeConfig>(() => ({
    ...DEFAULT_TAB_METRONOME,
    enabled: tabPrefs.metronomeEnabled,
    beatsPerBar: tabPrefs.metronomeBeatsPerBar,
    countInBeats: data.trackStudio.countInEnabled ? Math.max(1, tabPrefs.metronomeCountInBeats || 4) : 0,
  }));
  const handleMetronomeChange = useCallback(
    (next: TabMetronomeConfig) => {
      setMetronome(next);
      updateExercisePrefs('tabPlayer', {
        metronomeEnabled: next.enabled,
        metronomeBeatsPerBar: next.beatsPerBar,
        metronomeCountInBeats: next.countInBeats,
      });
      const nextCountIn = next.countInBeats > 0;
      if (nextCountIn !== data.trackStudio.countInEnabled) {
        setCountInEnabled(nextCountIn);
      }
    },
    [data.trackStudio.countInEnabled, setCountInEnabled, updateExercisePrefs],
  );
  const [countInStatus, setCountInStatus] = useState<{ beat: number; total: number } | null>(null);
  const [playCursor, setPlayCursor] = useState<{ bar: number; step: number }>({ bar: 0, step: 0 });
  const [pedalboardOpen, setPedalboardOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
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

  const safePlayCursor = useMemo<{ bar: number; step: number }>(() => {
    if (bars.length === 0) return { bar: 0, step: 0 };
    const bar = Math.max(0, Math.min(bars.length - 1, playCursor.bar));
    const maxStep = Math.max(0, (bars[bar]?.stepsPerBar ?? 16) - 1);
    const step = Math.max(0, Math.min(maxStep, playCursor.step));
    return { bar, step };
  }, [bars, playCursor]);

  const activeTempoBarIndex = isPlaying ? safePlayCursor.bar : safeCursor.barIndex;
  const effectiveBpm = useMemo(
    () => getEffectiveBpmAtBar(bars, bpm, activeTempoBarIndex),
    [activeTempoBarIndex, bars, bpm],
  );
  const hasAnyBarTempo = useMemo(
    () => bars.some((b) => typeof b.bpm === 'number' && b.bpm > 0),
    [bars],
  );

  const barValidation = useMemo(() => validateTabBars(bars), [bars]);

  const sections = useMemo<TabSectionAnchor[]>(() => {
    const out: TabSectionAnchor[] = [];
    for (let i = 0; i < bars.length; i += 1) {
      const b = bars[i]!;
      if (b.section && b.section.trim().length > 0) {
        out.push({ barIndex: b.index, barNumber: b.barNumber ?? i + 1, label: b.section.trim() });
      }
    }
    return out;
  }, [bars]);

  useEffect(() => {
    return () => {
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const engine = new TabPlaybackEngine();
    engine.onColumnScheduled = (column, expectedOutputAtMs, iteration) => {
      if (!matchEnabledRef.current || column.notes.length === 0) return;
      matchSessionRef.current.scheduleTarget(column.id, expectedOutputAtMs, column.notes, iteration);
    };
    engine.onCursor = (bar, step, _column, iteration) => {
      setPlayCursor({ bar, step });
      if (matchEnabledRef.current) {
        const res = matchSessionRef.current.advanceCursor(iteration, performance.now());
        if (res.changed) {
          setMatchMap(res.visibleMap);
          setLoopPass(res.passNumber);
        }
      }
    };
    engine.onCountInBeat = (beat, total) => {
      setCountInStatus(beat !== null ? { beat, total } : null);
    };
    engine.onEnded = () => {
      setIsPlaying(false);
      setPlayCursor({ bar: 0, step: 0 });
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
      backingTracks,
      activeTrackMuted,
      baseBpm: bpm,
      speedRatio,
      pedalboard: data.pedalboard,
      volume,
      metronome,
      metronomeSound: data.metronomeSound,
      loopEnabled,
      loopRange: activeLoopRange,
    });
  }, [
    activeLoopRange,
    activeTrackMuted,
    backingTracks,
    bars,
    bpm,
    data.metronomeSound,
    data.pedalboard,
    loopEnabled,
    metronome,
    speedRatio,
    volume,
  ]);

  // When a loop region is updated while playing, jump cleanly into the loop if playhead is outside it
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !isPlaying || !loopEnabled || !activeLoopRange) return;
    engine.setLoop(true, activeLoopRange);
    if (playCursor && !isPosInLoopRange(playCursor, activeLoopRange)) {
      matchSessionRef.current.reset();
      window.queueMicrotask(() => {
        setMatchMap({});
        setLoopPass(1);
      });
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
      resetMatchingState();
      const startPos = resolvePlayStartPos(safePlayCursor, loopEnabled, activeLoopRange);
      setPlayCursor(startPos);
      engine.setLoop(loopEnabled, activeLoopRange);
      engine.start(startPos);
      setIsPlaying(true);
    }
  }, [activeLoopRange, isPlaying, loopEnabled, resetMatchingState, safePlayCursor]);

  const handleSeekPlayCursor = useCallback(
    (pos: { bar: number; step: number }) => {
      if (bars.length === 0) return;
      const bar = Math.max(0, Math.min(bars.length - 1, pos.bar));
      const maxStep = Math.max(0, (bars[bar]?.stepsPerBar ?? 16) - 1);
      const step = Math.max(0, Math.min(maxStep, pos.step));
      const nextPos = { bar, step };
      setPlayCursor(nextPos);
      if (isPlaying && engineRef.current) {
        resetMatchingState();
        engineRef.current.setLoop(loopEnabled, activeLoopRange);
        engineRef.current.start(nextPos, { skipCountIn: true });
      }
    },
    [activeLoopRange, bars, isPlaying, loopEnabled, resetMatchingState],
  );

  const handleStop = useCallback(() => {
    engineRef.current?.stop();
    setIsPlaying(false);
    setPlayCursor({ bar: 0, step: 0 });
    setCountInStatus(null);
    resetMatchingState();
    setCursor((prev) => ({ ...prev, barIndex: 0, stepInBar: 0 }));
  }, [resetMatchingState]);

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
    (fret: number, waitForSecondDigit = false) => {
      setSelection(null);
      shiftAnchorRef.current = null;
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
      const next = setFretAtCursor(bars, safeCursor, fret, activeDuration, tuning);
      commitBars(next);
      const placed = next[safeCursor.barIndex]?.columns[safeCursor.stepInBar]?.notes.find(
        (n) => n.stringIndex === safeCursor.stringIndex,
      );
      if (placed) engineRef.current?.previewNote(placed);

      if (autoAdvance) {
        const curBar = next[safeCursor.barIndex];
        const stepDelta = curBar ? durationIdToSteps(activeDuration, curBar) : 2;
        const doAdvance = () => {
          setCursor((c) => advanceCursorSteps(next, c, stepDelta));
        };
        if (waitForSecondDigit) {
          autoAdvanceTimerRef.current = window.setTimeout(() => {
            autoAdvanceTimerRef.current = null;
            doAdvance();
          }, DIGIT_BUFFER_MS + 20);
        } else {
          doAdvance();
        }
      }
    },
    [activeDuration, autoAdvance, bars, commitBars, safeCursor, tuning],
  );

  // Live guitar input: routes either to play-along note matching OR step-entry tab authoring
  const lastPitchRef = useRef<{ midi: number; atMs: number } | null>(null);
  const lastStampedAtRef = useRef(0);
  const latestEditorRef = useRef({ bars, safeCursor, activeDuration, tuning, commitBars });
  useEffect(() => {
    latestEditorRef.current = { bars, safeCursor, activeDuration, tuning, commitBars };
  });

  const livePitch = useLivePitch(guitarInputEnabled || matchEnabled, {
    onPitchSample: (midiNote, compensatedAtMs) => {
      if (matchEnabledRef.current) {
        recentMatchMidiRef.current = { midi: midiNote, atMs: compensatedAtMs };
        const res = matchSessionRef.current.recordPitch(midiNote, compensatedAtMs);
        if (res.changed) {
          setMatchMap(res.visibleMap);
        }
        return;
      }
      lastPitchRef.current = { midi: midiNote, atMs: compensatedAtMs };
    },
    onAudioFrame: (samples, sampleRate, compensatedAtMs) => {
      if (!matchEnabledRef.current) return;
      const res = matchSessionRef.current.recordSpectralFrame(samples, sampleRate, compensatedAtMs);
      if (res.changed) {
        setMatchMap(res.visibleMap);
      }
    },
    onPickOnset: (compensatedAtMs) => {
      if (matchEnabledRef.current) {
        const recent = recentMatchMidiRef.current;
        const validRecentMidi = recent && compensatedAtMs - recent.atMs < 260 ? recent.midi : null;
        const res = matchSessionRef.current.recordOnset(compensatedAtMs, validRecentMidi);
        if (res.changed) {
          setMatchMap(res.visibleMap);
        }
        return;
      }
      if (compensatedAtMs - lastStampedAtRef.current < 240) return;
      const sample = lastPitchRef.current;
      if (!sample || compensatedAtMs - sample.atMs > 280) return;
      const { bars: curBars, safeCursor: curPos, activeDuration: dur, tuning: tun, commitBars: commit } =
        latestEditorRef.current;
      const mapped = findBestTabPositionForMidi(sample.midi, curPos.stringIndex, tun);
      if (!mapped) return;
      lastStampedAtRef.current = compensatedAtMs;
      const targetCursor: TabCursor = {
        barIndex: curPos.barIndex,
        stepInBar: curPos.stepInBar,
        stringIndex: mapped.stringIndex,
      };
      const nextBars = setFretAtCursor(curBars, targetCursor, mapped.fret, dur, tun);
      commit(nextBars, `Stamped fret ${mapped.fret} from guitar input`);
      const curBar = nextBars[targetCursor.barIndex];
      const delta = curBar ? durationIdToSteps(dur, curBar) : 2;
      setCursor(advanceCursorSteps(nextBars, targetCursor, delta));
    },
  });

  const handleToggleMatch = useCallback(() => {
    setMatchEnabled((prev) => {
      const next = !prev;
      if (next) setGuitarInputEnabled(false);
      return next;
    });
    resetMatchingState();
  }, [resetMatchingState]);

  const handleToggleGuitarInput = useCallback(() => {
    setGuitarInputEnabled((prev) => {
      const next = !prev;
      if (next) {
        setMatchEnabled(false);
        resetMatchingState();
      }
      return next;
    });
  }, [resetMatchingState]);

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

  const handleSetBendStyle = useCallback(
    (style: BendStyle) => {
      commitBars(setBendStyleAtCursor(bars, safeCursor, style), `Set bend style ${style}`);
    },
    [bars, commitBars, safeCursor],
  );

  const handleToggleDotted = useCallback(() => {
    commitBars(toggleDottedNotes(bars, safeCursor, safeSelection), 'Toggled dotted duration');
  }, [bars, commitBars, safeCursor, safeSelection]);

  const handleToggleTriplet = useCallback(() => {
    commitBars(toggleTripletNotes(bars, safeCursor, safeSelection), 'Toggled triplet feel');
  }, [bars, commitBars, safeCursor, safeSelection]);

  const handleToggleDeadNote = useCallback(() => {
    commitBars(
      toggleDeadNoteAtCursor(bars, safeCursor, activeDuration, tuning),
      'Toggled dead note (X)',
    );
  }, [activeDuration, bars, commitBars, safeCursor, tuning]);

  const handleToggleHarmonic = useCallback(
    (kind: HarmonicKind) => {
      commitBars(
        toggleHarmonic(bars, safeCursor, safeSelection, kind),
        `Toggled ${kind} harmonic`,
      );
    },
    [bars, commitBars, safeCursor, safeSelection],
  );

  const handleToggleRepeatStart = useCallback(
    (barIndex: number) => {
      commitBars(toggleBarRepeat(bars, barIndex, 'start'), `Toggled repeat start on Bar ${barIndex + 1}`);
    },
    [bars, commitBars],
  );

  const handleToggleRepeatEnd = useCallback(
    (barIndex: number) => {
      commitBars(toggleBarRepeat(bars, barIndex, 'end'), `Updated repeat end on Bar ${barIndex + 1}`);
    },
    [bars, commitBars],
  );

  const handleJumpToSection = useCallback((barIndex: number) => {
    setSelection(null);
    setCursor((c) => ({ ...c, barIndex, stepInBar: 0 }));
  }, []);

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

  const handleToggleGhostNote = useCallback(() => {
    commitBars(toggleGhostNote(bars, safeCursor, safeSelection), 'Toggled ghost note');
  }, [bars, commitBars, safeCursor, safeSelection]);

  const handleToggleLetRing = useCallback(() => {
    commitBars(toggleLetRing(bars, safeCursor, safeSelection), 'Toggled let ring');
  }, [bars, commitBars, safeCursor, safeSelection]);

  const handleToggleAccent = useCallback(() => {
    commitBars(toggleAccent(bars, safeCursor, safeSelection), 'Toggled accent');
  }, [bars, commitBars, safeCursor, safeSelection]);

  const handleCycleVolta = useCallback(
    (barIndex: number) => {
      commitBars(cycleBarVolta(bars, barIndex), `Updated alternate ending on bar ${barIndex + 1}`);
    },
    [bars, commitBars],
  );

  const handleCutSelectionOrNote = useCallback(() => {
    const copied = copyStepsToClipboard(bars, safeCursor, safeSelection);
    if (!copied) return;
    setNoteClipboard(copied);
    const cleared = safeSelection ? clearRange(bars, safeSelection) : clearNoteAtCursor(bars, safeCursor);
    commitBars(cleared, `Cut ${copied.steps.length} step(s)`);
    showAppToast({ tone: 'info', message: `Cut ${copied.steps.length} note step(s)` });
  }, [bars, commitBars, safeCursor, safeSelection]);

  const handleSelectAllBars = useCallback(() => {
    if (bars.length === 0) return;
    const lastIdx = bars.length - 1;
    const lastStep = Math.max(0, (bars[lastIdx]?.stepsPerBar ?? 16) - 1);
    setSelection({ startBar: 0, startStep: 0, endBar: lastIdx, endStep: lastStep });
    setStatusMessage(`Selected all ${bars.length} bars`);
  }, [bars]);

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

      if (mod && key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (mod && key.toLowerCase() === 'a') {
        e.preventDefault();
        handleSelectAllBars();
        return;
      }

      if (mod && key.toLowerCase() === 'x') {
        e.preventDefault();
        handleCutSelectionOrNote();
        return;
      }

      if (mod && key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateBarAt(safeCursor.barIndex);
        return;
      }

      if ((mod && key === 'Enter') || key === 'Insert') {
        e.preventDefault();
        const next = insertMeasureAfter(bars, safeCursor.barIndex);
        commitBars(next, `Inserted bar after bar ${safeCursor.barIndex + 1}`);
        setSelection(null);
        setCursor({
          barIndex: Math.min(next.length - 1, safeCursor.barIndex + 1),
          stepInBar: 0,
          stringIndex: safeCursor.stringIndex,
        });
        return;
      }

      if (mod && key.toLowerCase() === 'c') {
        const copied = copyStepsToClipboard(bars, safeCursor, safeSelection);
        if (copied) {
          e.preventDefault();
          setNoteClipboard(copied);
          setStatusMessage(`Copied ${copied.steps.length} step(s)`);
          showAppToast({ tone: 'info', message: `Copied ${copied.steps.length} note step(s)` });
        }
        return;
      }

      if (mod && key.toLowerCase() === 'v' && noteClipboard) {
        e.preventDefault();
        commitBars(pasteClipboardAtCursor(bars, safeCursor, noteClipboard), 'Pasted note steps');
        return;
      }

      if (key === 'Home' || key === 'End') {
        e.preventDefault();
        digitBufRef.current = null;
        setSelection(null);
        shiftAnchorRef.current = null;
        if (mod) {
          const targetBar = key === 'Home' ? 0 : Math.max(0, bars.length - 1);
          const targetStep =
            key === 'Home' ? 0 : Math.max(0, (bars[targetBar]?.stepsPerBar ?? 16) - 1);
          setCursor((c) => ({ ...c, barIndex: targetBar, stepInBar: targetStep }));
        } else {
          const targetStep = key === 'Home' ? 0 : Math.max(0, (safeBar?.stepsPerBar ?? 16) - 1);
          setCursor((c) => ({ ...c, stepInBar: targetStep }));
        }
        return;
      }

      if (key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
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
        // Alt+Shift+Up/Down: transpose selection or note by ±1 semitone
        if (e.altKey && e.shiftKey) {
          const deltaSemi = key === 'ArrowUp' ? 1 : -1;
          commitBars(
            transposeNotes(bars, safeCursor, safeSelection, deltaSemi, tuning),
            `Transposed ${deltaSemi > 0 ? '+1' : '-1'} semitone`,
          );
          return;
        }
        // Alt+Up/Down: Guitar-Pro string shift preserving exact MIDI pitch
        if (e.altKey && !safeSelection) {
          const shifted = shiftNoteStringKeepPitch(
            bars,
            safeCursor,
            key === 'ArrowUp' ? -1 : 1,
            tuning,
          );
          if (shifted.moved) {
            commitBars(shifted.bars, 'Shifted note string keeping pitch');
            setCursor(shifted.cursor);
          }
          return;
        }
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
        let mightBeTwoDigit = false;
        if (prev && prev.key === posKey && now - prev.atMs <= DIGIT_BUFFER_MS) {
          const combined = prev.digit * 10 + digit;
          if (combined <= 24) {
            finalFret = combined;
            digitBufRef.current = null;
          } else {
            digitBufRef.current = { digit, atMs: now, key: posKey };
            mightBeTwoDigit = digit === 1 || digit === 2;
          }
        } else {
          digitBufRef.current = { digit, atMs: now, key: posKey };
          mightBeTwoDigit = digit === 1 || digit === 2;
        }
        applyFret(finalFret, mightBeTwoDigit);
        return;
      }

      if (key === '.') {
        e.preventDefault();
        handleToggleDotted();
        return;
      }

      if (key === '/') {
        e.preventDefault();
        commitBars(toggleTripletNotes(bars, safeCursor, safeSelection), 'Toggled triplet subdivision');
        return;
      }

      if (key === '[') {
        e.preventDefault();
        commitBars(toggleBarRepeat(bars, safeCursor.barIndex, 'start'), `Toggled repeat start on bar ${safeCursor.barIndex + 1}`);
        return;
      }

      if (key === ']') {
        e.preventDefault();
        commitBars(toggleBarRepeat(bars, safeCursor.barIndex, 'end'), `Toggled repeat end on bar ${safeCursor.barIndex + 1}`);
        return;
      }

      if (key === 'Backspace' || key === 'Delete') {
        e.preventDefault();
        handleClearSelectionOrNote();
        return;
      }

      const lower = key.toLowerCase();
      if (lower === 'm' && e.shiftKey) {
        e.preventDefault();
        handleEditBarLabel(safeCursor.barIndex);
        return;
      }
      if (lower === 'x') {
        e.preventDefault();
        handleToggleDeadNote();
        return;
      }
      if (lower === 'o') {
        e.preventDefault();
        handleToggleGhostNote();
        return;
      }
      if (lower === 'i') {
        e.preventDefault();
        handleToggleLetRing();
        return;
      }
      if (lower === 'a' || key === '>') {
        e.preventDefault();
        handleToggleAccent();
        return;
      }
      if (lower === 'n') {
        e.preventDefault();
        handleToggleHarmonic('natural');
        return;
      }
      if (lower === 'k') {
        e.preventDefault();
        handleToggleHarmonic('pinch');
        return;
      }
      if (lower === 'r') {
        e.preventDefault();
        handleClearSelectionOrNote();
        if (safeBar) {
          const stepDelta = durationIdToSteps(activeDuration, safeBar);
          setCursor((c) => advanceCursorSteps(bars, c, stepDelta));
        }
        return;
      }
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
      if (lower === 't' || lower === 'l') {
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
      commitBars,
      handleClearSelectionOrNote,
      handleCutSelectionOrNote,
      handleDuplicateBarAt,
      handleEditBarLabel,
      handleRedo,
      handleSelectAllBars,
      handleSelectDuration,
      handleToggleAccent,
      handleToggleDeadNote,
      handleToggleDotted,
      handleToggleGhostNote,
      handleToggleHarmonic,
      handleToggleLetRing,
      handleTogglePlay,
      handleToggleTechnique,
      handleToggleTie,
      handleUndo,
      noteClipboard,
      safeBar,
      safeCursor,
      safeSelection,
      tuning,
    ],
  );

  const matchEntries = Object.values(matchMap);
  const matchHitCount = matchEntries.filter((v) => v === 'hit').length;
  const matchTotalCount = matchEntries.length;
  const matchAccuracyPct =
    matchTotalCount > 0 ? Math.round((matchHitCount / matchTotalCount) * 100) : 0;

  return (
    <div className={styles.editor}>
      <TabBuilderToolbar
        isPlaying={isPlaying}
        canStop={
          isPlaying ||
          safePlayCursor.bar > 0 ||
          safePlayCursor.step > 0 ||
          countInStatus !== null ||
          safeCursor.barIndex > 0 ||
          safeCursor.stepInBar > 0
        }
        loopEnabled={loopEnabled}
        metronome={metronome}
        countInStatus={countInStatus}
        bpm={effectiveBpm}
        speedRatio={speedRatio}
        isBarTempoOverride={hasAnyBarTempo}
        volume={volume}
        sections={sections}
        activeDuration={displayedDuration}
        activeNote={activeNote}
        activeColumnPm={Boolean(activeCol?.isPalmMuted)}
        activeBar={safeBar}
        selection={safeSelection}
        selectionSummary={selectionSummary}
        autoAdvance={autoAdvance}
        guitarInputEnabled={guitarInputEnabled}
        guitarInputNoteLabel={guitarInputEnabled ? livePitch.noteName : null}
        matchEnabled={matchEnabled}
        matchConnecting={matchEnabled && livePitch.isConnecting}
        matchInputLabel={inputShortLabel}
        matchDriverLabel={matchEnabled ? livePitch.driverLabel : null}
        matchNoteLabel={matchEnabled ? livePitch.noteName : null}
        matchHitCount={matchHitCount}
        matchTotalCount={matchTotalCount}
        matchAccuracyPct={matchAccuracyPct}
        matchLoopPass={loopPass}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        canvasId={canvasId}
        onTogglePlay={handleTogglePlay}
        onStop={handleStop}
        onToggleLoop={() => setLoopEnabled((v) => !v)}
        onToggleMatch={handleToggleMatch}
        onChangeMetronome={handleMetronomeChange}
        onChangeBpm={handleChangeToolbarBpm}
        onChangeSpeedRatio={(next) => {
          const clamped = Math.max(0.25, Math.min(1.5, Math.round(next * 100) / 100));
          setSpeedRatio(clamped);
          updateExercisePrefs('tabPlayer', { speedRatio: clamped });
        }}
        onChangeVolume={setVolume}
        onJumpToSection={handleJumpToSection}
        onChangeTimeSig={(beats, beatType) =>
          commitBars(
            updateMeasureMeta(bars, safeCursor.barIndex, { beats, beatType }),
            `Set time signature ${beats}/${beatType}`,
          )
        }
        onOpenPedalboard={() => setPedalboardOpen(true)}
        onSelectDuration={handleSelectDuration}
        onToggleDotted={handleToggleDotted}
        onToggleTriplet={handleToggleTriplet}
        onToggleTechnique={handleToggleTechnique}
        onSetBendSemitones={handleSetBendSemitones}
        onSetBendStyle={handleSetBendStyle}
        onToggleDeadNote={handleToggleDeadNote}
        onToggleGhostNote={handleToggleGhostNote}
        onToggleLetRing={handleToggleLetRing}
        onToggleAccent={handleToggleAccent}
        onToggleHarmonic={handleToggleHarmonic}
        onToggleTie={handleToggleTie}
        onClearSelectionOrNote={handleClearSelectionOrNote}
        onToggleAutoAdvance={() => setAutoAdvance((v) => !v)}
        onToggleGuitarInput={handleToggleGuitarInput}
        onOpenShortcuts={() => setShortcutsOpen(true)}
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
        playCursor={safePlayCursor}
        isPlaying={isPlaying}
        matchMap={matchEnabled ? matchMap : undefined}
        barValidations={barValidation.byIndex}
        editingLabelBarIndex={editingLabelBarIndex}
        editingTempoBarIndex={editingTempoBarIndex}
        onSelectCell={handleSelectCell}
        onSelectionChange={setSelection}
        onSeekPlayCursor={handleSeekPlayCursor}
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
        onToggleRepeatStart={handleToggleRepeatStart}
        onToggleRepeatEnd={handleToggleRepeatEnd}
        onCycleVolta={handleCycleVolta}
        onEditLabel={handleEditBarLabel}
        onEditTempo={handleEditBarTempo}
        onDelete={handleDeleteBarAt}
      />

      <div className={styles.shortcutStrip}>
        <span>
          <kbd>Right-Click Bar</kbd> Insert / Repeats / Voltas / Tempo
        </span>
        <span>
          <kbd>⌘C</kbd>/<kbd>⌘X</kbd>/<kbd>⌘V</kbd> Copy/Cut/Paste
        </span>
        <span>
          <kbd>⌥↑↓</kbd> Shift String · <kbd>⇧⌥↑↓</kbd> Transpose
        </span>
        <span>
          <kbd>L</kbd> Tie · <kbd>O</kbd> Ghost · <kbd>I</kbd> Let Ring · <kbd>A</kbd> Accent · <kbd>X</kbd> Dead
        </span>
        <span>
          <kbd>[</kbd>/<kbd>]</kbd> Repeats · <kbd>?</kbd> All Shortcuts
        </span>
      </div>

      <p role="status" className="sr-only">
        {statusMessage}
      </p>

      {shortcutsOpen && (
        <TabShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      )}

      {pedalboardOpen && (
        <PedalboardModal
          open={pedalboardOpen}
          board={data.pedalboard}
          namStatus={namStatus}
          onChange={setPedalboard}
          onAuditionClean={() => engineRef.current?.auditionCleanChord()}
          onAuditionRiff={() => engineRef.current?.auditionMetalRiff()}
          onClose={() => setPedalboardOpen(false)}
        />
      )}
    </div>
  );
}
