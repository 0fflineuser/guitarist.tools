import { useCallback, useEffect, useRef, useState } from 'react';
import {
  barsToAsciiTab,
  parseAsciiTabToBars,
  recomputeBarsMidiForTuning,
  type TabTrack,
} from '../../domain/tabModel';
import { normalizeGuitarTuning, type GuitarTuningConfig } from '../../domain/tuning';
import { exportTabDocumentToPdf } from '../../domain/pdf/exportTabPdf';
import { tabTrackToPdfDocument } from '../../domain/pdf/types';
import {
  TabMatchSession,
  type NoteMatchStatus,
} from '../../domain/tabMatcher';
import { formatChainSummary } from '../../domain/pedalboard';
import {
  DEFAULT_TAB_METRONOME,
  isPosInLoopRange,
  resolvePlayStartPos,
  resolveSeekWithLoop,
  TabPlaybackEngine,
  type TabLoopRange,
  type TabMetronomeConfig,
  type TabPos,
} from '../../audio/guitarSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useLivePitch } from '../../state/useLivePitch';
import { usePractice } from '../../state/store';
import { useStickyStuckState } from '../../utils/useStickyStuckState';
import { Badge, Button, Card, ModalDialog } from '../ui/Primitives';
import { RigPresetPicker } from '../rig/RigPresetPicker';
import { MetronomePopoverControl } from './MetronomePopoverControl';
import { PedalboardModal } from './PedalboardModal';
import { TabSheetView } from './TabSheetView';
import { TabTuningControl } from './TabTuningControl';
import styles from './TabPlayer.module.css';

const SPEED_PRESETS = [0.5, 0.75, 0.9, 1.0, 1.15] as const;

interface TabPlayerProps {
  track: TabTrack;
  songTitle?: string;
  songArtist?: string;
  songSubtitle?: string;
  notes?: readonly string[];
  onUpdateTrack: (updated: TabTrack) => void;
}

/** Interactive guitar tab player with configurable Pedalboard/Amp rig, bar looping, speed %, and live matching. */
export function TabPlayer({
  track,
  songTitle,
  songArtist,
  songSubtitle,
  notes,
  onUpdateTrack,
}: TabPlayerProps) {
  const { data, setPedalboard, setCountInEnabled } = usePractice();
  const { inputShortLabel } = getRuntimeCapabilities();
  const engineRef = useRef<TabPlaybackEngine | null>(null);
  const stickyHostRef = useRef<HTMLDivElement | null>(null);
  const isControlsStuck = useStickyStuckState(stickyHostRef);

  const [isPlaying, setIsPlaying] = useState(false);
  const [speedRatio, setSpeedRatio] = useState(1.0);
  const [volume, setVolume] = useState(0.82);
  const [pedalboardOpen, setPedalboardOpen] = useState(false);
  const [namStatus, setNamStatus] = useState<{ state: 'idle' | 'loading' | 'ready' | 'error'; message?: string }>({
    state: 'idle',
  });

  const [loopEnabled, setLoopEnabled] = useState(false);
  const [loopRange, setLoopRange] = useState<TabLoopRange | null>(null);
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

  const [activeCursor, setActiveCursor] = useState<{ bar: number; step: number } | null>(null);

  // Live guitar play-along matching (Fractal AM4 CoreAudio 32f Dry DI + latency-compensated window)
  const [matchEnabled, setMatchEnabled] = useState(false);
  const [matchMap, setMatchMap] = useState<Record<string, NoteMatchStatus>>({});
  const [loopPass, setLoopPass] = useState(1);

  const matchSessionRef = useRef(new TabMatchSession());
  const recentMidiRef = useRef<{ midi: number; atMs: number } | null>(null);
  const matchEnabledRef = useRef(false);
  useEffect(() => {
    matchEnabledRef.current = matchEnabled;
  }, [matchEnabled]);

  const resetMatchingState = useCallback(() => {
    matchSessionRef.current.reset();
    setMatchMap({});
    setLoopPass(1);
  }, []);

  const pitch = useLivePitch(matchEnabled, {
    onPitchSample: (midiNote, compensatedAtMs) => {
      recentMidiRef.current = { midi: midiNote, atMs: compensatedAtMs };
      const res = matchSessionRef.current.recordPitch(midiNote, compensatedAtMs);
      if (res.changed) {
        setMatchMap(res.visibleMap);
      }
    },
    onPickOnset: (compensatedAtMs) => {
      const recent = recentMidiRef.current;
      const validRecentMidi = recent && compensatedAtMs - recent.atMs < 260 ? recent.midi : null;
      const res = matchSessionRef.current.recordOnset(compensatedAtMs, validRecentMidi);
      if (res.changed) {
        setMatchMap(res.visibleMap);
      }
    },
  });

  // Inline ASCII editor
  const [isEditingAscii, setIsEditingAscii] = useState(false);
  const [asciiDraft, setAsciiDraft] = useState(track.rawAscii);

  useEffect(() => {
    const engine = new TabPlaybackEngine();
    engine.onColumnScheduled = (column, expectedOutputAtMs, iteration) => {
      if (!matchEnabledRef.current || column.notes.length === 0) return;
      matchSessionRef.current.scheduleTarget(column.id, expectedOutputAtMs, column.notes, iteration);
    };
    engine.onCursor = (bar, step, _column, iteration) => {
      setActiveCursor({ bar, step });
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
      setActiveCursor(null);
      setCountInStatus(null);
    };
    engine.onNamStatus = (status) => {
      setNamStatus(status);
    };
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.configure({
      bars: track.bars,
      baseBpm: track.bpm,
      speedRatio,
      pedalboard: data.pedalboard,
      volume,
      metronome,
      loopEnabled,
      loopRange,
    });
  }, [
    track.bars,
    track.bpm,
    speedRatio,
    data.pedalboard,
    volume,
    metronome,
    loopEnabled,
    loopRange,
  ]);

  const togglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (isPlaying) {
      engine.stop();
      setIsPlaying(false);
      setCountInStatus(null);
    } else {
      resetMatchingState();
      const startPos = resolvePlayStartPos(activeCursor, loopEnabled, loopRange);
      setActiveCursor(startPos);
      engine.setLoop(loopEnabled, loopRange);
      engine.start(startPos);
      setIsPlaying(true);
    }
  }, [activeCursor, isPlaying, loopEnabled, loopRange, resetMatchingState]);

  const handleStop = useCallback(() => {
    engineRef.current?.stop();
    setIsPlaying(false);
    setActiveCursor(null);
    setCountInStatus(null);
    resetMatchingState();
  }, [resetMatchingState]);

  const handleToggleLoop = () => {
    if (loopEnabled) {
      setLoopEnabled(false);
      setLoopRange(null);
      engineRef.current?.setLoop(false, null);
    } else {
      setLoopEnabled(true);
      engineRef.current?.setLoop(true, loopRange);
    }
  };

  const handleLoopRangeChange = useCallback(
    (next: TabLoopRange) => {
      setLoopRange(next);
      resetMatchingState();
      const loopStart: TabPos = { bar: next.startBar, step: next.startStep };
      const engine = engineRef.current;
      if (engine) {
        engine.setLoop(true, next);
        if (isPlaying && (!activeCursor || !isPosInLoopRange(activeCursor, next))) {
          setActiveCursor(loopStart);
          engine.start(loopStart);
        }
      }
      if (!isPlaying) {
        setActiveCursor(loopStart);
      }
    },
    [activeCursor, isPlaying, resetMatchingState],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      togglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay]);

  const handleJumpToPos = useCallback(
    (pos: TabPos) => {
      const engine = engineRef.current;
      if (!engine) return;
      const { startPos, nextLoopEnabled, nextLoopRange } = resolveSeekWithLoop(
        pos,
        loopEnabled,
        loopRange,
      );
      if (nextLoopEnabled !== loopEnabled) setLoopEnabled(nextLoopEnabled);
      if (nextLoopRange !== loopRange) setLoopRange(nextLoopRange);
      resetMatchingState();
      setActiveCursor(startPos);
      engine.setLoop(nextLoopEnabled, nextLoopRange);
      if (isPlaying) {
        engine.start(startPos);
      }
    },
    [isPlaying, loopEnabled, loopRange, resetMatchingState],
  );

  const trackTuning = normalizeGuitarTuning(track.tuning);

  const handleChangeTuning = (nextTuning: GuitarTuningConfig) => {
    const nextBars = recomputeBarsMidiForTuning(track.bars, nextTuning);
    const nextAscii = nextBars.length > 0 ? barsToAsciiTab(nextBars, nextTuning) : track.rawAscii;
    setAsciiDraft(nextAscii);
    onUpdateTrack({
      ...track,
      tuning: nextTuning,
      bars: nextBars,
      rawAscii: nextAscii,
    });
  };

  const handleSaveAscii = () => {
    const bars = parseAsciiTabToBars(asciiDraft, trackTuning);
    onUpdateTrack({
      ...track,
      tuning: trackTuning,
      rawAscii: asciiDraft,
      bars,
    });
    setIsEditingAscii(false);
  };

  const effectiveBpm = Math.round(track.bpm * speedRatio);
  const matchEntries = Object.values(matchMap);
  const hitCount = matchEntries.filter((v) => v === 'hit').length;
  const accuracyPct = matchEntries.length > 0 ? Math.round((hitCount / matchEntries.length) * 100) : 0;

  return (
    <div className={styles.player}>
      <div
        ref={stickyHostRef}
        className={`${styles.stickyControlsHost} ${isControlsStuck ? styles.stickyControlsHostStuck : ''}`}
      >
        <Card className={styles.controlsCard}>
          <div className={styles.transportRow}>
            <div className={styles.leftTransport}>
              <button
                type="button"
                className={`${styles.toolBtn} ${styles.toolBtnPrimary}`}
                onClick={togglePlay}
                disabled={track.bars.length === 0}
                title={isPlaying ? 'Pause playback (Space)' : 'Play tab (Space)'}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {isPlaying ? 'pause' : 'play_arrow'}
                </span>
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </button>

              <button
                type="button"
                className={styles.toolBtn}
                onClick={handleStop}
                disabled={!isPlaying && activeCursor === null && countInStatus === null}
                title="Stop playback and return to start"
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  stop
                </span>
                <span>Stop</span>
              </button>

            <button
              type="button"
              className={`${styles.toolBtn} ${matchEnabled ? styles.toolBtnActive : ''}`}
              aria-pressed={matchEnabled}
              onClick={() => {
                setMatchEnabled((v) => !v);
                resetMatchingState();
              }}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {matchEnabled ? 'mic' : 'mic_off'}
              </span>
              <span>
                {pitch.isConnecting
                  ? `Connecting ${inputShortLabel}…`
                  : matchEnabled
                    ? `Matching ${inputShortLabel}`
                    : 'Match Guitar'}
              </span>
            </button>

            <button
              type="button"
              className={`${styles.toolBtn} ${loopEnabled ? styles.toolBtnActive : ''}`}
              aria-pressed={loopEnabled}
              onClick={handleToggleLoop}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                repeat
              </span>
              <span>{loopEnabled ? 'Loop On' : 'Loop'}</span>
            </button>

            <MetronomePopoverControl
              value={metronome}
              countInStatus={countInStatus}
              onChange={handleMetronomeChange}
            />

            <RigPresetPicker
              onOpenEditor={() => setPedalboardOpen(true)}
              editorButtonLabel="Edit Rig"
              buttonClassName={styles.toolBtn}
            />
          </div>

          <div className={styles.rightMeta}>
            {matchEnabled && (
              <>
                {pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}
                <Badge tone={pitch.noteName ? 'info' : 'neutral'}>
                  {pitch.noteName ? `Note: ${pitch.noteName}` : 'Listening…'}
                </Badge>
                <Badge tone={accuracyPct >= 80 ? 'success' : 'accent'}>
                  {loopEnabled ? `Pass ${loopPass} · ` : ''}
                  {accuracyPct}% ({hitCount}/{matchEntries.length})
                </Badge>
              </>
            )}
            <TabTuningControl value={trackTuning} onChange={handleChangeTuning} />
            <button
              type="button"
              className={`${styles.toolBtn} ${styles.toolBtnGhost}`}
              disabled={track.bars.length === 0 && !track.rawAscii.trim()}
              onClick={() =>
                void exportTabDocumentToPdf(
                  tabTrackToPdfDocument(track, {
                    title: songTitle,
                    artist: songArtist,
                    subtitle: songSubtitle,
                    notes,
                    guitarTuning: trackTuning,
                  }),
                )
              }
              title="Export this tab as an engraved PDF"
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                picture_as_pdf
              </span>
              <span>Export PDF</span>
            </button>
            <button
              type="button"
              className={`${styles.toolBtn} ${styles.toolBtnGhost} ${isEditingAscii ? styles.toolBtnActive : ''}`}
              onClick={() => {
                setAsciiDraft(track.rawAscii);
                setIsEditingAscii(true);
              }}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                edit_note
              </span>
              <span>Edit Tab</span>
            </button>
          </div>
        </div>

        <div className={styles.settingsGrid}>
          <div className={styles.controlBlock}>
            <div className={styles.blockHead}>
              <span>Tempo &amp; Speed</span>
              <span className="mono-tabular">
                {Math.round(speedRatio * 100)}% · <strong>{effectiveBpm} BPM</strong>
              </span>
            </div>
            <div className={styles.speedBarRow}>
              <input
                type="range"
                className={styles.slimRange}
                min={0.25}
                max={1.5}
                step={0.05}
                value={speedRatio}
                onChange={(e) => setSpeedRatio(Number(e.target.value))}
                aria-label="Playback speed percentage"
              />
              <div className={styles.speedCapsule} role="group" aria-label="Speed presets">
                {SPEED_PRESETS.map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    className={`${styles.speedPill} ${Math.abs(speedRatio - ratio) < 0.01 ? styles.speedPillActive : ''}`}
                    onClick={() => setSpeedRatio(ratio)}
                  >
                    {Math.round(ratio * 100)}%
                  </button>
                ))}
              </div>
              <label className={styles.inlineBpm}>
                <span>BPM</span>
                <input
                  type="number"
                  min={40}
                  max={260}
                  value={track.bpm}
                  onChange={(e) =>
                    onUpdateTrack({ ...track, bpm: Math.max(40, Math.min(260, Number(e.target.value) || 120)) })
                  }
                />
              </label>
            </div>
          </div>

          <div className={styles.controlBlock}>
            <div className={styles.blockHead}>
              <span>Guitar Rig &amp; Volume</span>
              <span className="mono-tabular">{Math.round(volume * 100)}%</span>
            </div>
            <div className={styles.rigRow}>
              <span className={`${styles.rigChainPill} mono-tabular`} title={formatChainSummary(data.pedalboard)}>
                {formatChainSummary(data.pedalboard)}
              </span>
              <input
                type="range"
                className={styles.slimRange}
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                aria-label="Guitar playback volume"
              />
            </div>
            <p
              className={`${styles.loopHint} ${loopEnabled ? styles.loopHintActive : ''}`}
              title={
                loopEnabled
                  ? loopRange
                    ? `Looping Bar ${loopRange.startBar + 1}.${loopRange.startStep + 1} → Bar ${loopRange.endBar + 1}.${loopRange.endStep + 1} · Click to move cursor (before for lead-in), or drag to change.`
                    : 'Loop active — drag across notes to set loop, or click anywhere to move cursor.'
                  : 'Click any beat to seek, or enable Loop to drag-select a bar range.'
              }
            >
              {loopEnabled
                ? loopRange
                  ? `Looping Bar ${loopRange.startBar + 1}.${loopRange.startStep + 1} → Bar ${loopRange.endBar + 1}.${loopRange.endStep + 1} · Drag to adjust.`
                  : 'Loop active — drag across notes to set loop range.'
                : 'Click any beat to seek, or enable Loop to drag-select a range.'}
            </p>
          </div>
        </div>
        </Card>
      </div>

      <Card className={styles.scoreCard}>
        <TabSheetView
          bars={track.bars}
          bpm={effectiveBpm}
          tuning={trackTuning}
          activeCursor={activeCursor}
          matchMap={matchMap}
          loopEnabled={loopEnabled}
          loopRange={loopRange}
          isPlaying={isPlaying}
          onLoopRangeChange={handleLoopRangeChange}
          onJumpToPos={handleJumpToPos}
        />
      </Card>

      <ModalDialog
        open={isEditingAscii}
        size="xl"
        title={`Edit ASCII Tab — ${track.name}`}
        onClose={() => setIsEditingAscii(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsEditingAscii(false)}>
              Cancel
            </Button>
            <Button variant="primary" icon="save" onClick={handleSaveAscii}>
              Apply &amp; Re-Parse
            </Button>
          </>
        }
      >
        <div className={styles.editorHead}>
          <span className={styles.emptyMsg}>
            Edit raw ASCII tablature directly or adjust tuning before re-parsing.
          </span>
          <TabTuningControl value={trackTuning} onChange={handleChangeTuning} showLabel />
        </div>
        <textarea
          rows={12}
          className={`${styles.asciiTextarea} mono-tabular`}
          value={asciiDraft}
          onChange={(e) => setAsciiDraft(e.target.value)}
          aria-label={`ASCII tablature for ${track.name}`}
        />
      </ModalDialog>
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
