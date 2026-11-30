import { useCallback, useEffect, useRef, useState } from 'react';
import {
  parseAsciiTabToBars,
  type TabTrack,
} from '../../domain/tabModel';
import {
  collectExpiredMisses,
  matchOnsetToPalmMuteTarget,
  matchPitchToTargets,
  type ScheduledTabTarget,
} from '../../domain/tabMatcher';
import { formatChainSummary } from '../../domain/pedalboard';
import { TabPlaybackEngine, type TabLoopRange, type TabPos } from '../../audio/guitarSynth';
import { useLivePitch } from '../../state/useLivePitch';
import { usePractice } from '../../state/store';
import { Badge, Button, Card } from '../ui/Primitives';
import { PedalboardModal } from './PedalboardModal';
import { TabSheetView } from './TabSheetView';
import styles from './TabPlayer.module.css';

const SPEED_PRESETS = [0.5, 0.75, 0.9, 1.0, 1.15] as const;

interface TabPlayerProps {
  track: TabTrack;
  onUpdateTrack: (updated: TabTrack) => void;
}

/** Interactive guitar tab player with configurable Pedalboard/Amp rig, bar looping, speed %, and live matching. */
export function TabPlayer({ track, onUpdateTrack }: TabPlayerProps) {
  const { data, setPedalboard } = usePractice();
  const engineRef = useRef<TabPlaybackEngine | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [speedRatio, setSpeedRatio] = useState(1.0);
  const [volume, setVolume] = useState(0.82);
  const [clickEnabled, setClickEnabled] = useState(true);
  const [pedalboardOpen, setPedalboardOpen] = useState(false);
  const [namStatus, setNamStatus] = useState<{ state: 'idle' | 'loading' | 'ready' | 'error'; message?: string }>({
    state: 'idle',
  });

  const [loopEnabled, setLoopEnabled] = useState(false);
  const [loopRange, setLoopRange] = useState<TabLoopRange | null>(null);

  const [activeCursor, setActiveCursor] = useState<{ bar: number; step: number } | null>(null);

  // Live guitar play-along matching (Fractal AM4 CoreAudio 32f Dry DI + latency-compensated window)
  const [matchEnabled, setMatchEnabled] = useState(false);
  const [matchMap, setMatchMap] = useState<Record<string, 'hit' | 'miss'>>({});

  const scheduledTargetsRef = useRef<ScheduledTabTarget[]>([]);
  const recentMidiRef = useRef<{ midi: number; atMs: number } | null>(null);
  const matchEnabledRef = useRef(false);
  useEffect(() => {
    matchEnabledRef.current = matchEnabled;
  }, [matchEnabled]);

  const pitch = useLivePitch(matchEnabled, {
    onPitchSample: (midiNote, compensatedAtMs) => {
      recentMidiRef.current = { midi: midiNote, atMs: compensatedAtMs };
      const matchedId = matchPitchToTargets(scheduledTargetsRef.current, midiNote, compensatedAtMs);
      if (matchedId) {
        setMatchMap((prev) => (prev[matchedId] === 'hit' ? prev : { ...prev, [matchedId]: 'hit' }));
      }
    },
    onPickOnset: (compensatedAtMs) => {
      const recent = recentMidiRef.current;
      const validRecentMidi = recent && compensatedAtMs - recent.atMs < 260 ? recent.midi : null;
      const matchedId = matchOnsetToPalmMuteTarget(
        scheduledTargetsRef.current,
        compensatedAtMs,
        validRecentMidi,
      );
      if (matchedId) {
        setMatchMap((prev) => (prev[matchedId] === 'hit' ? prev : { ...prev, [matchedId]: 'hit' }));
      }
    },
  });

  // Inline ASCII editor
  const [isEditingAscii, setIsEditingAscii] = useState(false);
  const [asciiDraft, setAsciiDraft] = useState(track.rawAscii);

  useEffect(() => {
    const engine = new TabPlaybackEngine();
    engine.onColumnScheduled = (column, expectedOutputAtMs) => {
      if (!matchEnabledRef.current || column.notes.length === 0) return;
      const targets = scheduledTargetsRef.current;
      // Avoid duplicate entry if same column loops; replace old instance cleanly
      const idx = targets.findIndex((t) => t.colId === column.id);
      const entry: ScheduledTabTarget = {
        colId: column.id,
        expectedAtMs: expectedOutputAtMs,
        notes: column.notes,
        hasPalmMute: column.notes.some((n) => n.technique === 'pm'),
        status: 'pending',
      };
      if (idx >= 0) {
        targets[idx] = entry;
      } else {
        targets.push(entry);
      }
      if (targets.length > 48) {
        targets.splice(0, targets.length - 48);
      }
    };
    engine.onCursor = (bar, step) => {
      setActiveCursor({ bar, step });
      if (matchEnabledRef.current) {
        const expired = collectExpiredMisses(scheduledTargetsRef.current, performance.now());
        if (expired.length > 0) {
          setMatchMap((prev) => {
            const next = { ...prev };
            let changed = false;
            for (const id of expired) {
              if (!next[id]) {
                next[id] = 'miss';
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        }
      }
    };
    engine.onEnded = () => {
      setIsPlaying(false);
      setActiveCursor(null);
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
      clickEnabled,
      loopEnabled,
      loopRange,
    });
  }, [
    track.bars,
    track.bpm,
    speedRatio,
    data.pedalboard,
    volume,
    clickEnabled,
    loopEnabled,
    loopRange,
  ]);

  const togglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (isPlaying) {
      engine.stop();
      setIsPlaying(false);
    } else {
      scheduledTargetsRef.current = [];
      setMatchMap({});
      const startPos: TabPos =
        loopEnabled && loopRange
          ? { bar: loopRange.startBar, step: loopRange.startStep }
          : { bar: 0, step: 0 };
      engine.start(startPos);
      setIsPlaying(true);
    }
  }, [isPlaying, loopEnabled, loopRange]);

  const handleToggleLoop = () => {
    if (loopEnabled) {
      setLoopEnabled(false);
      setLoopRange(null);
    } else {
      setLoopEnabled(true);
    }
  };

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

  const handleJumpToPos = useCallback((pos: TabPos) => {
    const engine = engineRef.current;
    if (!engine) return;
    if (isPlaying) {
      engine.start(pos);
    } else {
      setActiveCursor(pos);
    }
  }, [isPlaying]);

  const handlePreviewNote = useCallback((note: Parameters<TabPlaybackEngine['previewNote']>[0]) => {
    engineRef.current?.previewNote(note);
  }, []);

  const handleSaveAscii = () => {
    const bars = parseAsciiTabToBars(asciiDraft);
    onUpdateTrack({
      ...track,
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
      <Card className={styles.controlsCard}>
        <div className={styles.transportRow}>
          <div className={styles.leftTransport}>
            <Button
              variant="primary"
              size="lg"
              icon={isPlaying ? 'stop' : 'play_arrow'}
              onClick={togglePlay}
              disabled={track.bars.length === 0}
            >
              {isPlaying ? 'Stop' : 'Play Tab'}
            </Button>

            <Button
              variant={matchEnabled ? 'primary' : 'secondary'}
              size="md"
              icon={matchEnabled ? 'mic' : 'mic_off'}
              onClick={() => {
                setMatchEnabled((v) => !v);
                setMatchMap({});
                scheduledTargetsRef.current = [];
              }}
            >
              {pitch.isConnecting ? 'Connecting AM4…' : matchEnabled ? 'Matching Guitar' : 'Play Along & Match'}
            </Button>

            <button
              type="button"
              className={`${styles.chip} ${clickEnabled ? styles.chipActive : ''}`}
              onClick={() => setClickEnabled((v) => !v)}
            >
              Click {clickEnabled ? 'On' : 'Off'}
            </button>

            <Button
              variant={loopEnabled ? 'primary' : 'secondary'}
              size="md"
              icon="repeat"
              aria-pressed={loopEnabled}
              onClick={handleToggleLoop}
            >
              {loopEnabled ? 'Loop On' : 'Loop'}
            </Button>
          </div>

          <div className={styles.rightMeta}>
            {matchEnabled && (
              <>
                {pitch.driverLabel && <Badge tone="neutral">{pitch.driverLabel}</Badge>}
                <Badge tone={pitch.noteName ? 'info' : 'neutral'}>
                  {pitch.noteName ? `Guitar: ${pitch.noteName}` : 'Listening…'}
                </Badge>
                <Badge tone={accuracyPct >= 80 ? 'success' : 'accent'}>
                  Match {accuracyPct}% ({hitCount}/{matchEntries.length})
                </Badge>
              </>
            )}
            <Button variant="ghost" size="sm" icon="edit_note" onClick={() => setIsEditingAscii((v) => !v)}>
              {isEditingAscii ? 'Close Editor' : 'Edit Tab'}
            </Button>
          </div>
        </div>

        <div className={styles.settingsGrid}>
          <div className={styles.controlBlock}>
            <div className={styles.blockHead}>
              <span>Speed &amp; Tempo</span>
              <span className="mono-tabular">
                {Math.round(speedRatio * 100)}% · <strong>{effectiveBpm} BPM</strong> (base {track.bpm})
              </span>
            </div>
            <input
              type="range"
              min={0.25}
              max={1.5}
              step={0.05}
              value={speedRatio}
              onChange={(e) => setSpeedRatio(Number(e.target.value))}
              aria-label="Playback speed percentage"
            />
            <div className={styles.chipRow}>
              {SPEED_PRESETS.map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  className={`${styles.chip} ${Math.abs(speedRatio - ratio) < 0.01 ? styles.chipActive : ''}`}
                  onClick={() => setSpeedRatio(ratio)}
                >
                  {Math.round(ratio * 100)}%
                </button>
              ))}
              <label className={styles.inlineBpm}>
                <span>Base BPM</span>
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
              <span>Guitar Sound &amp; Volume</span>
              <span className="mono-tabular">{Math.round(volume * 100)}%</span>
            </div>
            <div className={styles.rigRow}>
              <Button variant="secondary" size="sm" icon="tune" onClick={() => setPedalboardOpen(true)}>
                Configure Pedalboard
              </Button>
              <span className={`${styles.rigChainPill} mono-tabular`} title={formatChainSummary(data.pedalboard)}>
                {formatChainSummary(data.pedalboard)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-label="Guitar playback volume"
            />
          </div>

          <div className={styles.controlBlock}>
            <div className={styles.blockHead}>
              <span>Note-to-Note Looper</span>
              <button
                type="button"
                className={`${styles.chip} ${loopEnabled ? styles.chipActive : ''}`}
                aria-pressed={loopEnabled}
                onClick={handleToggleLoop}
              >
                {loopEnabled ? 'Active' : 'Off'}
              </button>
            </div>
            <p className={styles.loopHint}>
              {!loopEnabled
                ? 'Enable Loop, then drag across any notes on the TAB sheet to create and resize a fine-grained loop.'
                : loopRange
                  ? `Looping Bar ${loopRange.startBar + 1}.${loopRange.startStep + 1} → Bar ${loopRange.endBar + 1}.${loopRange.endStep + 1} · Drag edge handles to fine-tune.`
                  : 'Drag across any notes on the TAB sheet below to set your loop start and end.'}
            </p>
          </div>
        </div>
      </Card>

      {isEditingAscii && (
        <Card className={styles.editorCard}>
          <div className={styles.editorHead}>
            <h3>Edit ASCII Tab ({track.name})</h3>
            <Button variant="primary" size="sm" icon="save" onClick={handleSaveAscii}>
              Apply &amp; Re-Parse
            </Button>
          </div>
          <textarea
            rows={10}
            className={`${styles.asciiTextarea} mono-tabular`}
            value={asciiDraft}
            onChange={(e) => setAsciiDraft(e.target.value)}
          />
        </Card>
      )}

      <Card className={styles.scoreCard}>
        <TabSheetView
          bars={track.bars}
          bpm={effectiveBpm}
          activeCursor={activeCursor}
          matchMap={matchMap}
          loopEnabled={loopEnabled}
          loopRange={loopRange}
          isPlaying={isPlaying}
          onLoopRangeChange={setLoopRange}
          onJumpToPos={handleJumpToPos}
          onPreviewNote={handlePreviewNote}
        />
      </Card>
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
