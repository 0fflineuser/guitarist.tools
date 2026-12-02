import { memo, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import type { MetronomeSound, Subdivision } from '../../domain/types';
import {
  findBeatStateAtTime,
  type ActiveBeatState,
  type EffectiveBeat,
} from '../../tracks/beatMapMath';
import type { PlaybackTimeListener } from '../../tracks/useMultiTrackAudio';
import type {
  BeatMap,
  BeatMapOverridesPatch,
  SmartMetronomeSettings,
  TempoMultiplier,
} from '../../tracks/types';
import { Badge, Button, Card, SegmentedControl } from '../ui/Primitives';
import pageStyles from '../../pages/TrackExtractionPage.module.css';
import styles from './SmartMetronomeBar.module.css';

interface SmartMetronomeBarProps {
  readonly beatMap: BeatMap | null;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly isPlaying: boolean;
  readonly isLoadingBeatMap: boolean;
  readonly isAnalyzing: boolean;
  readonly analysisError: string | null;
  readonly settings: SmartMetronomeSettings;
  readonly onSettingsChange: (patch: Partial<SmartMetronomeSettings>) => void;
  readonly onAnalyze: (force?: boolean) => Promise<void>;
  readonly onUpdateOverrides: (patch: BeatMapOverridesPatch) => void;
  readonly onResetOverrides: () => void;
}

type SubdivisionKey = '1' | '2' | '3' | '4';
type FeelKey = '0.5' | '1' | '2';

const SUBDIVISION_OPTIONS: readonly { readonly value: SubdivisionKey; readonly label: string }[] = [
  { value: '1', label: '1/4' },
  { value: '2', label: '1/8' },
  { value: '3', label: 'Trip' },
  { value: '4', label: '1/16' },
];

const FEEL_OPTIONS: readonly { readonly value: FeelKey; readonly label: string }[] = [
  { value: '0.5', label: '½×' },
  { value: '1', label: '1×' },
  { value: '2', label: '2×' },
];

const SOUND_OPTIONS: readonly { readonly value: MetronomeSound; readonly label: string }[] = [
  { value: 'woodblock', label: 'Woodblock' },
  { value: 'synth', label: 'Synth' },
  { value: 'cowbell', label: 'Cowbell' },
];

function AnalysisErrorBanner({ message }: { readonly message: string }) {
  return (
    <div role="alert" className={pageStyles.errorBox}>
      <span className="material-symbols-outlined" aria-hidden="true">
        error
      </span>
      <span>{message}</span>
    </div>
  );
}

function BeatPulseDots({
  meter,
  activeBeatInBar,
  isPlaying,
  accentDownbeat,
}: {
  readonly meter: number;
  readonly activeBeatInBar: number;
  readonly isPlaying: boolean;
  readonly accentDownbeat: boolean;
}) {
  return (
    <span className={styles.beatDots} aria-hidden="true">
      {Array.from({ length: Math.min(meter, 12) }, (_, idx) => {
        const beatNum = idx + 1;
        const isActive = isPlaying && beatNum === activeBeatInBar;
        const dotClass = isActive
          ? beatNum === 1 && accentDownbeat
            ? `${styles.beatDot} ${styles.beatDotDownbeat}`
            : `${styles.beatDot} ${styles.beatDotActive}`
          : styles.beatDot;
        return <span key={beatNum} className={dotClass} />;
      })}
    </span>
  );
}

const BeatAudioControls = memo(function BeatAudioControls({
  settings,
  onSettingsChange,
}: {
  readonly settings: SmartMetronomeSettings;
  readonly onSettingsChange: (patch: Partial<SmartMetronomeSettings>) => void;
}) {
  const volumeId = useId();
  const soundId = useId();
  const volumePercent = Math.round(settings.volume * 100);
  const volumeVars = {
    '--attr-min': 0,
    '--attr-max': 200,
    '--control-value': volumePercent,
  } as CSSProperties;

  return (
    <div className={styles.rightGroup}>
      <div className={styles.volumeWrap}>
        <label htmlFor={volumeId} className={styles.fieldLabel}>
          Vol
        </label>
        <input
          id={volumeId}
          type="range"
          className={pageStyles.studioSlider}
          style={volumeVars}
          min={0}
          max={200}
          step={1}
          value={volumePercent}
          aria-valuetext={`Metronome volume ${volumePercent} percent`}
          onChange={(event) => onSettingsChange({ volume: Number(event.target.value) / 100 })}
        />
        <span className={`${styles.volumePct} mono-tabular`}>{volumePercent}%</span>
      </div>

      <div className={styles.controlField}>
        <label htmlFor={soundId} className={styles.fieldLabel}>
          Click
        </label>
        <select
          id={soundId}
          className={styles.compactSelect}
          value={settings.soundType}
          onChange={(event) =>
            onSettingsChange({ soundType: event.target.value as MetronomeSound })
          }
        >
          {SOUND_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <SegmentedControl<SubdivisionKey>
        ariaLabel="Metronome subdivision"
        value={String(settings.subdivision) as SubdivisionKey}
        onChange={(key) => onSettingsChange({ subdivision: Number(key) as Subdivision })}
        options={SUBDIVISION_OPTIONS}
      />

      <button
        type="button"
        className={`${styles.accentToggleBtn} ${
          settings.accentDownbeat ? styles.accentToggleBtnOn : ''
        }`}
        aria-pressed={settings.accentDownbeat}
        onClick={() => onSettingsChange({ accentDownbeat: !settings.accentDownbeat })}
      >
        Accent 1
      </button>
    </div>
  );
});

const BeatGridAdjustmentPanel = memo(function BeatGridAdjustmentPanel({
  beatMap,
  meter,
  onUpdateOverrides,
  onResetOverrides,
  onAnalyze,
}: {
  readonly beatMap: BeatMap;
  readonly meter: number;
  readonly onUpdateOverrides: (patch: BeatMapOverridesPatch) => void;
  readonly onResetOverrides: () => void;
  readonly onAnalyze: (force?: boolean) => Promise<void>;
}) {
  const offsetId = useId();
  const offsetMs = Math.round(beatMap.overrides.offset_ms);
  const hasCustomOverrides =
    beatMap.overrides.tempo_multiplier !== 1 ||
    beatMap.overrides.downbeat_shift !== 0 ||
    beatMap.overrides.offset_ms !== 0;

  const offsetVars = {
    '--attr-min': -100,
    '--attr-max': 100,
    '--control-value': offsetMs,
  } as CSSProperties;

  const handleShiftDownbeat = () => {
    const nextShift = (beatMap.overrides.downbeat_shift + 1) % Math.max(1, meter);
    onUpdateOverrides({ downbeat_shift: nextShift });
  };

  return (
    <details className={styles.gridDetails}>
      <summary className={styles.gridSummary}>
        <span>Adjust Beat Grid{hasCustomOverrides ? ' (Modified)' : ''}</span>
      </summary>

      <div className={styles.gridPanel}>
        <div className={styles.gridControls}>
          <div className={styles.controlField}>
            <span className={styles.fieldLabel}>Feel</span>
            <SegmentedControl<FeelKey>
              ariaLabel="Tempo feel multiplier"
              value={String(beatMap.overrides.tempo_multiplier) as FeelKey}
              onChange={(key) =>
                onUpdateOverrides({ tempo_multiplier: Number(key) as TempoMultiplier })
              }
              options={FEEL_OPTIONS}
            />
          </div>

          <Button variant="secondary" size="sm" icon="sync_alt" onClick={handleShiftDownbeat}>
            Shift Beat 1
            {beatMap.overrides.downbeat_shift > 0 ? ` (+${beatMap.overrides.downbeat_shift})` : ''}
          </Button>

          <div className={styles.offsetWrap}>
            <label htmlFor={offsetId} className={styles.fieldLabel}>
              Offset
            </label>
            <input
              id={offsetId}
              type="range"
              className={pageStyles.studioSlider}
              style={offsetVars}
              min={-100}
              max={100}
              step={1}
              value={offsetMs}
              aria-valuetext={`${offsetMs} milliseconds`}
              onChange={(event) => onUpdateOverrides({ offset_ms: Number(event.target.value) })}
            />
            <span className={`${styles.volumePct} mono-tabular`}>
              {offsetMs > 0 ? `+${offsetMs}` : offsetMs}ms
            </span>
          </div>

          {hasCustomOverrides && (
            <Button variant="secondary" size="sm" onClick={onResetOverrides}>
              Reset
            </Button>
          )}

          <Button variant="secondary" size="sm" icon="refresh" onClick={() => void onAnalyze(true)}>
            Re-analyze
          </Button>
        </div>

        <span className={styles.gridHint}>
          {beatMap.engine === 'beat_this' ? `Beat This! (${beatMap.model})` : 'DSP Fallback'} &middot;
          Shift+Click any waveform to snap to Beat 1
        </span>
      </div>
    </details>
  );
});

/** Isolated live beat readout that subscribes to `subscribeTime` without re-rendering metronome controls. */
const MetronomeLiveReadout = memo(function MetronomeLiveReadout({
  beatMap,
  effectiveBeats,
  getCurrentTime,
  subscribeTime,
  isPlaying,
  accentDownbeat,
}: {
  readonly beatMap: BeatMap;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly isPlaying: boolean;
  readonly accentDownbeat: boolean;
}) {
  const [activeBeat, setActiveBeat] = useState<ActiveBeatState | null>(() =>
    findBeatStateAtTime(effectiveBeats, getCurrentTime()),
  );
  const lastBeatKeyRef = useRef<string>('');

  useEffect(() => {
    const syncBeat = (timeSec: number) => {
      const next = findBeatStateAtTime(effectiveBeats, timeSec);
      const key = next
        ? `${next.barIndex}:${next.beatInBar}:${next.beatsPerBar}:${Math.round(next.localBpm)}`
        : 'none';
      if (key === lastBeatKeyRef.current) return;
      lastBeatKeyRef.current = key;
      setActiveBeat(next);
    };
    syncBeat(getCurrentTime());
    return subscribeTime(syncBeat);
  }, [effectiveBeats, getCurrentTime, subscribeTime]);

  const displayedBpm = Math.round(
    activeBeat?.localBpm ?? beatMap.median_bpm * beatMap.overrides.tempo_multiplier,
  );
  const meter = activeBeat?.beatsPerBar ?? beatMap.dominant_beats_per_bar;
  const displayedBar = (activeBeat?.barIndex ?? 0) + 1;

  return (
    <div className={styles.readoutGroup}>
      <span className={`${styles.bpmValue} mono-tabular`}>{displayedBpm} BPM</span>
      <span className={`${styles.barReadout} mono-tabular`}>
        Bar {displayedBar} &middot; {meter}/4
      </span>
      {beatMap.is_variable_tempo && (
        <Badge tone="accent">
          Dynamic {Math.round(beatMap.min_bpm)}–{Math.round(beatMap.max_bpm)}
        </Badge>
      )}
      <BeatPulseDots
        meter={meter}
        activeBeatInBar={activeBeat?.beatInBar ?? 1}
        isPlaying={isPlaying}
        accentDownbeat={accentDownbeat}
      />
    </div>
  );
});

/** Studio bar for AI beat detection, live tempo/bar readout, and Smart Metronome controls. */
export const SmartMetronomeBar = memo(function SmartMetronomeBar({
  beatMap,
  effectiveBeats,
  getCurrentTime,
  subscribeTime,
  isPlaying,
  isLoadingBeatMap,
  isAnalyzing,
  analysisError,
  settings,
  onSettingsChange,
  onAnalyze,
  onUpdateOverrides,
  onResetOverrides,
}: SmartMetronomeBarProps) {
  const progressId = useId();

  if (isAnalyzing) {
    return (
      <Card className={styles.bar}>
        <div className={styles.analyzingWrap}>
          <label htmlFor={progressId} className={styles.analyzingLabel}>
            Detecting exact beats, downbeats, and tempo changes with Beat This! (final0)…
          </label>
          <progress id={progressId} className={pageStyles.nativeProgress} />
        </div>
      </Card>
    );
  }

  if (!beatMap || beatMap.beats.length === 0) {
    return (
      <Card className={styles.bar}>
        <div className={styles.detectPrompt}>
          <div className={styles.detectCopy}>
            <span className={styles.detectTitle}>Smart Metronome (AI Tempo Map)</span>
            <span className={styles.detectSub}>
              {isLoadingBeatMap
                ? 'Checking saved beat map…'
                : 'Analyze this track locally with Beat This! (final0) to lock the metronome to live tempo and meter changes.'}
            </span>
          </div>
          <Button
            variant="primary"
            size="sm"
            icon="auto_awesome"
            disabled={isLoadingBeatMap}
            onClick={() => void onAnalyze(false)}
          >
            Detect Beats
          </Button>
        </div>
        {analysisError && <AnalysisErrorBanner message={analysisError} />}
      </Card>
    );
  }

  const dominantMeter = beatMap.dominant_beats_per_bar;

  return (
    <Card className={styles.bar}>
      <div className={styles.primaryRow}>
        <div className={styles.leftGroup}>
          <button
            type="button"
            className={`${styles.powerBtn} ${settings.enabled ? styles.powerBtnActive : ''}`}
            aria-pressed={settings.enabled}
            onClick={() => onSettingsChange({ enabled: !settings.enabled })}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {settings.enabled ? 'volume_up' : 'music_note'}
            </span>
            <span>Smart Metronome</span>
          </button>

          <MetronomeLiveReadout
            beatMap={beatMap}
            effectiveBeats={effectiveBeats}
            getCurrentTime={getCurrentTime}
            subscribeTime={subscribeTime}
            isPlaying={isPlaying}
            accentDownbeat={settings.accentDownbeat}
          />
        </div>

        <BeatAudioControls settings={settings} onSettingsChange={onSettingsChange} />
      </div>

      <BeatGridAdjustmentPanel
        beatMap={beatMap}
        meter={dominantMeter}
        onUpdateOverrides={onUpdateOverrides}
        onResetOverrides={onResetOverrides}
        onAnalyze={onAnalyze}
      />

      {analysisError && <AnalysisErrorBanner message={analysisError} />}
    </Card>
  );
});
