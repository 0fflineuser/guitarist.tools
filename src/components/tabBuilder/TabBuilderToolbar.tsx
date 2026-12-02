import { useEffect, useRef } from 'react';
import type { TabMetronomeConfig } from '../../audio/guitarSynth';
import {
  DURATION_OPTIONS,
  type NoteDurationId,
  type SelectionSummary,
  type TabSelectionRange,
  type TabTechniqueId,
} from '../../domain/tabBuilder';
import type { BendStyle, HarmonicKind, TabBar, TabNote } from '../../domain/tabModel';
import { useStickyStuckState } from '../../utils/useStickyStuckState';
import { RigPresetPicker } from '../rig/RigPresetPicker';
import { BpmInput } from '../tabs/BpmInput';
import { MetronomePopoverControl } from '../tabs/MetronomePopoverControl';
import styles from './TabBuilder.module.css';

export interface TabSectionAnchor {
  readonly barIndex: number;
  readonly barNumber: number;
  readonly label: string;
}

export interface TabBuilderToolbarProps {
  isPlaying: boolean;
  canStop: boolean;
  loopEnabled: boolean;
  metronome: TabMetronomeConfig;
  countInStatus: { beat: number; total: number } | null;
  bpm: number;
  speedRatio: number;
  isBarTempoOverride?: boolean;
  volume: number;
  invalidBarCount: number;
  sections: readonly TabSectionAnchor[];
  activeDuration: NoteDurationId;
  activeNote: TabNote | null;
  activeColumnPm: boolean;
  activeBar: TabBar | null;
  selection: TabSelectionRange | null;
  selectionSummary: SelectionSummary | null;
  autoAdvance: boolean;
  guitarInputEnabled: boolean;
  guitarInputNoteLabel: string | null;
  matchEnabled: boolean;
  matchConnecting: boolean;
  matchInputLabel: string;
  matchDriverLabel: string | null;
  matchNoteLabel: string | null;
  matchHitCount: number;
  matchTotalCount: number;
  matchAccuracyPct: number;
  matchLoopPass: number;
  canUndo: boolean;
  canRedo: boolean;
  canvasId: string;
  onTogglePlay: () => void;
  onStop: () => void;
  onToggleLoop: () => void;
  onToggleMatch: () => void;
  onChangeMetronome: (next: TabMetronomeConfig) => void;
  onChangeBpm: (bpm: number) => void;
  onChangeSpeedRatio: (ratio: number) => void;
  onChangeVolume: (volume: number) => void;
  onJumpToSection: (barIndex: number) => void;
  onJumpToInvalidBar: () => void;
  onChangeTimeSig: (beats: number, beatType: 4 | 8) => void;
  onOpenPedalboard: () => void;
  onSelectDuration: (dur: NoteDurationId) => void;
  onToggleDotted: () => void;
  onToggleTriplet: () => void;
  onToggleTechnique: (tech: TabTechniqueId) => void;
  onSetBendSemitones: (semitones: number) => void;
  onSetBendStyle: (style: BendStyle) => void;
  onToggleDeadNote: () => void;
  onToggleGhostNote: () => void;
  onToggleLetRing: () => void;
  onToggleAccent: () => void;
  onToggleHarmonic: (kind: HarmonicKind) => void;
  onToggleTie: () => void;
  onClearSelectionOrNote: () => void;
  onToggleAutoAdvance: () => void;
  onToggleGuitarInput: () => void;
  onDismissSelection: () => void;
  onOpenShortcuts: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

const TIME_SIGNATURES: readonly { readonly value: string; readonly beats: number; readonly beatType: 4 | 8; readonly label: string }[] = [
  { value: '4/4', beats: 4, beatType: 4, label: '4/4' },
  { value: '3/4', beats: 3, beatType: 4, label: '3/4' },
  { value: '2/4', beats: 2, beatType: 4, label: '2/4' },
  { value: '5/4', beats: 5, beatType: 4, label: '5/4' },
  { value: '6/4', beats: 6, beatType: 4, label: '6/4' },
  { value: '7/4', beats: 7, beatType: 4, label: '7/4' },
  { value: '6/8', beats: 6, beatType: 8, label: '6/8' },
  { value: '7/8', beats: 7, beatType: 8, label: '7/8' },
  { value: '9/8', beats: 9, beatType: 8, label: '9/8' },
  { value: '12/8', beats: 12, beatType: 8, label: '12/8' },
];

const SPEED_OPTIONS = [0.5, 0.75, 0.9, 1.0, 1.15] as const;

const BEND_PITCH_OPTIONS: readonly { semitones: number; label: string; title: string }[] = [
  { semitones: 1, label: '½', title: 'Half-step bend (½)' },
  { semitones: 2, label: '1', title: 'Full-step bend (1)' },
  { semitones: 3, label: '1½', title: '1½-step bend' },
];

const BEND_STYLE_OPTIONS: readonly { style: BendStyle; label: string; title: string }[] = [
  { style: 'bend', label: '↗', title: 'Bend up' },
  { style: 'bend-release', label: '↗↘', title: 'Bend & release' },
  { style: 'pre-bend', label: '↑↘', title: 'Pre-bend & release' },
];

const TECHNIQUES: readonly { id: TabTechniqueId; label: string; title: string }[] = [
  { id: 'h', label: 'H', title: 'Hammer-on (H)' },
  { id: 'p', label: 'P', title: 'Pull-off (P)' },
  { id: 'b', label: 'Bend', title: 'Bend (B)' },
  { id: 's', label: 'Slide', title: 'Slide (S)' },
  { id: 'v', label: 'Vib', title: 'Vibrato (V)' },
  { id: 'pm', label: 'P.M.', title: 'Palm Mute (M)' },
];

/**
 * Compact sticky Guitar-Pro-parity notation & transport toolbar adhering to WAI-ARIA `role="toolbar"`
 * with native `focusgroup="toolbar wrap"`, progressive roving-tabindex fallback, and flush-top sticky state.
 */
export function TabBuilderToolbar({
  isPlaying,
  canStop,
  loopEnabled,
  metronome,
  countInStatus,
  bpm,
  speedRatio,
  isBarTempoOverride = false,
  volume,
  invalidBarCount,
  sections,
  activeDuration,
  activeNote,
  activeColumnPm,
  activeBar,
  selection,
  selectionSummary,
  autoAdvance,
  guitarInputEnabled,
  guitarInputNoteLabel,
  matchEnabled,
  matchConnecting,
  matchInputLabel,
  matchDriverLabel,
  matchNoteLabel,
  matchHitCount,
  matchTotalCount,
  matchAccuracyPct,
  matchLoopPass,
  canUndo,
  canRedo,
  canvasId,
  onTogglePlay,
  onStop,
  onToggleLoop,
  onToggleMatch,
  onChangeMetronome,
  onChangeBpm,
  onChangeSpeedRatio,
  onChangeVolume,
  onJumpToSection,
  onJumpToInvalidBar,
  onChangeTimeSig,
  onOpenPedalboard,
  onSelectDuration,
  onToggleDotted,
  onToggleTriplet,
  onToggleTechnique,
  onSetBendSemitones,
  onSetBendStyle,
  onToggleDeadNote,
  onToggleGhostNote,
  onToggleLetRing,
  onToggleAccent,
  onToggleHarmonic,
  onToggleTie,
  onClearSelectionOrNote,
  onToggleAutoAdvance,
  onToggleGuitarInput,
  onDismissSelection,
  onOpenShortcuts,
  onUndo,
  onRedo,
}: TabBuilderToolbarProps) {
  const stickyHostRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const lastNonZeroVolumeRef = useRef(0.82);
  const isStuck = useStickyStuckState(stickyHostRef);

  const handleToggleMute = () => {
    if (volume > 0.01) {
      lastNonZeroVolumeRef.current = volume;
      onChangeVolume(0);
    } else {
      onChangeVolume(lastNonZeroVolumeRef.current || 0.82);
    }
  };

  // Roving-tabindex fallback ONLY when browser lacks native `focusgroup` support
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || 'focusGroup' in HTMLElement.prototype) return;

    const getItems = () =>
      Array.from(bar.querySelectorAll<HTMLElement>('button, input, select')).filter(
        (el) => !el.closest('[popover]'),
      );

    const items = getItems();
    items.forEach((el, idx) => {
      el.tabIndex = idx === 0 ? 0 : -1;
    });

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      const list = getItems();
      if (target && list.includes(target)) {
        list.forEach((el) => {
          el.tabIndex = el === target ? 0 : -1;
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.tagName === 'INPUT' || target.tagName === 'SELECT') return;
      const list = getItems();
      const idx = list.indexOf(target);
      if (idx < 0) return;

      const rtl = getComputedStyle(bar).direction === 'rtl';
      let nextIdx: number;
      if (e.key === 'ArrowRight') nextIdx = (idx + (rtl ? -1 : 1) + list.length) % list.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx + (rtl ? 1 : -1) + list.length) % list.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = list.length - 1;
      else return;

      e.preventDefault();
      list[nextIdx]?.focus();
    };

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const currentBeats = activeBar?.beats ?? 4;
  const currentBeatType = activeBar?.beatType ?? 4;
  const currentTimeSigValue = `${currentBeats}/${currentBeatType}`;
  const activeSectionBar = activeBar?.index ?? 0;

  return (
    <div
      ref={stickyHostRef}
      className={`${styles.toolbarStickyHost} ${isStuck ? styles.toolbarStickyHostStuck : ''}`}
    >
      <div className={styles.toolbarStack}>
        <div
          ref={toolbarRef}
          role="toolbar"
          aria-label="Tab builder controls"
          aria-controls={canvasId}
          className={styles.toolbarBands}
          {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
        >
          {/* Band 1 — Transport, Timing & Tone */}
          <div className={styles.toolbarBand}>
            <div role="group" aria-label="Playback transport" className={styles.toolbarCluster}>
              <button
                type="button"
                className={`${styles.tbBtn} ${styles.tbBtnPrimary}`}
                onClick={onTogglePlay}
                title={isPlaying ? 'Pause playback (Space)' : 'Play tab (Space)'}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {isPlaying ? 'pause' : 'play_arrow'}
                </span>
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </button>

              <button
                type="button"
                className={styles.tbBtn}
                aria-disabled={!canStop}
                onClick={() => {
                  if (canStop) onStop();
                }}
                title="Stop playback and return to start"
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  stop
                </span>
                <span>Stop</span>
              </button>

              <button
                type="button"
                className={styles.tbBtn}
                aria-pressed={loopEnabled}
                onClick={onToggleLoop}
                title="Loop playback"
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  repeat
                </span>
                <span>Loop</span>
              </button>

              <MetronomePopoverControl
                value={metronome}
                countInStatus={countInStatus}
                onChange={onChangeMetronome}
              />
            </div>

            <div role="group" aria-label="Tempo, meter, and sections" className={styles.toolbarCluster}>
              <label
                className={`${styles.inlineField} ${isBarTempoOverride ? styles.inlineFieldTempoActive : ''}`}
                title={
                  isBarTempoOverride
                    ? `Active bar tempo (♩=${bpm} BPM) — updates automatically across tempo changes`
                    : 'Tempo in BPM'
                }
              >
                <span>BPM</span>
                <BpmInput value={bpm} onChange={onChangeBpm} ariaLabel="Tempo BPM" />
              </label>

              <label className={styles.inlineSelect} title="Playback practice speed (non-destructive)">
                <select
                  value={speedRatio}
                  onChange={(e) => onChangeSpeedRatio(Number(e.target.value))}
                  aria-label="Playback speed"
                >
                  {SPEED_OPTIONS.map((sp) => (
                    <option key={sp} value={sp}>
                      {Math.round(sp * 100)}%
                    </option>
                  ))}
                </select>
              </label>

              <label className={styles.inlineSelect} title="Measure time signature">
                <span>Time</span>
                <select
                  value={currentTimeSigValue}
                  onChange={(e) => {
                    const chosen = TIME_SIGNATURES.find((t) => t.value === e.target.value);
                    if (chosen) onChangeTimeSig(chosen.beats, chosen.beatType);
                  }}
                  aria-label="Measure time signature"
                >
                  {TIME_SIGNATURES.map((ts) => (
                    <option key={ts.value} value={ts.value}>
                      {ts.label}
                    </option>
                  ))}
                </select>
              </label>

              {sections.length > 0 && (
                <label className={styles.inlineSelect} title="Jump to song section">
                  <select
                    value={
                      [...sections].reverse().find((s) => s.barIndex <= activeSectionBar)?.barIndex ??
                      sections[0]!.barIndex
                    }
                    onChange={(e) => onJumpToSection(Number(e.target.value))}
                    aria-label="Jump to section"
                  >
                    {sections.map((sec) => (
                      <option key={`${sec.barIndex}-${sec.label}`} value={sec.barIndex}>
                        {sec.label} (Bar {sec.barNumber})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div role="group" aria-label="Audio output, amp rig, and live matching" className={`${styles.toolbarCluster} ${styles.toolbarClusterEnd}`}>
              <div className={styles.volumeControl} title={`Playback volume (${Math.round(volume * 100)}%)`}>
                <button
                  type="button"
                  className={styles.volumeMuteBtn}
                  onClick={handleToggleMute}
                  aria-label={volume <= 0.01 ? 'Unmute tab playback' : 'Mute tab playback'}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {volume <= 0.01 ? 'volume_off' : volume < 0.5 ? 'volume_down' : 'volume_up'}
                  </span>
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={volume}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (next > 0.01) lastNonZeroVolumeRef.current = next;
                    onChangeVolume(next);
                  }}
                  aria-label="Tab playback volume"
                  className={styles.volumeSlider}
                />
              </div>

              <RigPresetPicker
                onOpenEditor={onOpenPedalboard}
                editorButtonLabel="Rig"
                buttonClassName={styles.tbBtn}
              />

              <button
                type="button"
                className={`${styles.tbBtn} ${matchEnabled ? styles.tbBtnMatchActive : ''}`}
                aria-pressed={matchEnabled}
                onClick={onToggleMatch}
                title="Play along with your guitar and see live hit/miss note matching on the tab"
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {matchEnabled ? 'mic' : 'mic_off'}
                </span>
                <span>
                  {matchConnecting
                    ? `Connecting ${matchInputLabel}…`
                    : matchEnabled
                      ? `Matching ${matchInputLabel}`
                      : 'Match Guitar'}
                </span>
              </button>
            </div>
          </div>

          {/* Band 2 — Structured Guitar Pro Notation Palette */}
          <div className={`${styles.toolbarBand} ${styles.toolbarBandNotation}`}>
            {/* Rhythm & Duration Cluster */}
            <div role="group" aria-label="Note duration" className={styles.paletteCluster}>
              <span className={styles.clusterTag} aria-hidden="true">
                Rhythm
              </span>
              <div className={styles.clusterButtons}>
                {DURATION_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`${styles.tbBtn} ${styles.tbMono}`}
                    aria-pressed={
                      selection
                        ? selectionSummary?.uniformDuration === opt.id
                        : activeDuration === opt.id
                    }
                    onClick={() => onSelectDuration(opt.id)}
                    title={selection ? `Set all selected notes to ${opt.label}` : opt.label}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
                <span className={styles.clusterDiv} aria-hidden="true" />
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={Boolean(activeNote?.dotted)}
                  onClick={onToggleDotted}
                  title="Dotted note duration (.)"
                >
                  ·
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={activeNote?.tuplet === 3}
                  onClick={onToggleTriplet}
                  title="Triplet feel (/)"
                >
                  3
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={
                    selection ? Boolean(selectionSummary?.allTied) : Boolean(activeNote?.tied)
                  }
                  onClick={onToggleTie}
                  title={selection ? 'Toggle tie across selection (L / T)' : 'Tie note sustain (L / T)'}
                >
                  ⌒ Tie
                </button>
              </div>
            </div>

            {/* Technique Cluster */}
            <div role="group" aria-label="Guitar techniques" className={styles.paletteCluster}>
              <span className={styles.clusterTag} aria-hidden="true">
                Technique
              </span>
              <div className={styles.clusterButtons}>
                {TECHNIQUES.map((tech) => {
                  const pressed = selection
                    ? tech.id === 'pm'
                      ? Boolean(selectionSummary?.allPalmMuted)
                      : selectionSummary?.uniformTechnique === tech.id
                    : tech.id === 'pm'
                      ? activeColumnPm || activeNote?.technique === 'pm'
                      : activeNote?.technique === tech.id;
                  return (
                    <span key={tech.id} className={styles.toolGroup}>
                      <button
                        type="button"
                        className={`${styles.tbBtn} ${styles.tbMono}`}
                        aria-pressed={pressed}
                        onClick={() => onToggleTechnique(tech.id)}
                        title={selection ? `Apply ${tech.title} to selection` : tech.title}
                      >
                        {tech.label}
                      </button>
                      {tech.id === 'b' && !selection && activeNote?.technique === 'b' && (
                        <div className={styles.bendPitchGroup} role="group" aria-label="Bend pitch">
                          {BEND_PITCH_OPTIONS.map((opt) => (
                            <button
                              key={opt.semitones}
                              type="button"
                              className={`${styles.bendPitchBtn} ${styles.tbMono}`}
                              aria-pressed={(activeNote.bendSemitones ?? 2) === opt.semitones}
                              onClick={() => onSetBendSemitones(opt.semitones)}
                              title={opt.title}
                            >
                              {opt.label}
                            </button>
                          ))}
                          <span className={styles.bendGroupDivider} aria-hidden="true" />
                          {BEND_STYLE_OPTIONS.map((opt) => (
                            <button
                              key={opt.style}
                              type="button"
                              className={`${styles.bendPitchBtn} ${styles.tbMono}`}
                              aria-pressed={(activeNote.bendStyle ?? 'bend') === opt.style}
                              onClick={() => onSetBendStyle(opt.style)}
                              title={opt.title}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Dynamics & Harmonics Cluster */}
            <div role="group" aria-label="Dynamics and harmonics" className={styles.paletteCluster}>
              <span className={styles.clusterTag} aria-hidden="true">
                Dynamics
              </span>
              <div className={styles.clusterButtons}>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={Boolean(activeNote?.dead)}
                  onClick={onToggleDeadNote}
                  title="Dead / muted note (X)"
                >
                  X
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={Boolean(activeNote?.ghost)}
                  onClick={onToggleGhostNote}
                  title="Ghost note — soft velocity (O)"
                >
                  (n)
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={Boolean(activeNote?.letRing)}
                  onClick={onToggleLetRing}
                  title="Let ring — extended sustain (I)"
                >
                  L.R.
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={Boolean(activeNote?.accent)}
                  onClick={onToggleAccent}
                  title="Accented note (A)"
                >
                  &gt;
                </button>
                <span className={styles.clusterDiv} aria-hidden="true" />
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={activeNote?.harmonic === 'natural'}
                  onClick={() => onToggleHarmonic('natural')}
                  title="Natural harmonic <12> (N)"
                >
                  N.H.
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={activeNote?.harmonic === 'pinch'}
                  onClick={() => onToggleHarmonic('pinch')}
                  title="Pinch harmonic P.H. (K)"
                >
                  P.H.
                </button>
              </div>
            </div>

            {/* Entry Mode & History Cluster */}
            <div role="group" aria-label="Entry tools and history" className={`${styles.paletteCluster} ${styles.toolbarClusterEnd}`}>
              <span className={styles.clusterTag} aria-hidden="true">
                Edit
              </span>
              <div className={styles.clusterButtons}>
                <button
                  type="button"
                  className={styles.tbBtn}
                  aria-pressed={autoAdvance}
                  onClick={onToggleAutoAdvance}
                  title="Auto-advance cursor by note duration after entering a fret"
                >
                  <span>Auto →</span>
                </button>
                <button
                  type="button"
                  className={`${styles.tbBtn} ${guitarInputEnabled ? styles.tbBtnListening : ''}`}
                  aria-pressed={guitarInputEnabled}
                  onClick={onToggleGuitarInput}
                  title="Step-enter tabs by playing notes on your guitar (live pitch detection)"
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {guitarInputEnabled ? 'mic' : 'mic_none'}
                  </span>
                  <span>{guitarInputEnabled ? (guitarInputNoteLabel ?? 'Listening…') : 'Guitar In'}</span>
                </button>
                <span className={styles.clusterDiv} aria-hidden="true" />
                <button
                  type="button"
                  className={styles.tbBtn}
                  aria-label={selection ? 'Clear selected notes' : 'Clear note at cursor'}
                  onClick={onClearSelectionOrNote}
                  title={selection ? 'Clear selected range (Backspace / Delete)' : 'Clear note (Backspace / Delete)'}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    backspace
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.tbBtn}
                  aria-label="Undo"
                  aria-disabled={!canUndo}
                  onClick={() => canUndo && onUndo()}
                  title="Undo (Cmd/Ctrl+Z)"
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    undo
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.tbBtn}
                  aria-label="Redo"
                  aria-disabled={!canRedo}
                  onClick={() => canRedo && onRedo()}
                  title="Redo (Cmd/Ctrl+Shift+Z or Cmd/Ctrl+Y)"
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    redo
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.tbBtn}
                  aria-label="Guitar Pro keyboard shortcuts"
                  onClick={onOpenShortcuts}
                  title="Keyboard shortcuts (?)"
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    keyboard
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Contextual Status Strip (only rendered when matching, validation warning, or range selection is active) */}
          {(matchEnabled || invalidBarCount > 0 || selection) && (
            <div className={styles.toolbarStatusRow}>
              {matchEnabled && (
                <div className={styles.matchStatusGroup} role="status" aria-live="polite">
                  {matchDriverLabel && (
                    <span className={`${styles.matchPill} mono-tabular`}>{matchDriverLabel}</span>
                  )}
                  <span
                    className={`${styles.matchPill} ${matchNoteLabel ? styles.matchPillNote : ''} mono-tabular`}
                  >
                    {matchNoteLabel ? `Note: ${matchNoteLabel}` : 'Listening…'}
                  </span>
                  <span
                    className={`${styles.matchPill} ${matchTotalCount > 0 && matchAccuracyPct >= 80 ? styles.matchPillSuccess : styles.matchPillAccent} mono-tabular`}
                  >
                    {loopEnabled ? `Pass ${matchLoopPass} · ` : ''}
                    {matchAccuracyPct}% ({matchHitCount}/{matchTotalCount})
                  </span>
                </div>
              )}

              {invalidBarCount > 0 && (
                <button
                  type="button"
                  className={styles.validationPill}
                  onClick={onJumpToInvalidBar}
                  title="Jump to measure exceeding beat capacity"
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    error
                  </span>
                  <span className="mono-tabular">
                    {invalidBarCount} {invalidBarCount === 1 ? 'bar' : 'bars'} &gt; 1
                  </span>
                </button>
              )}

              {selection && (
                <div className={styles.selectionPill} role="status">
                  <span className="mono-tabular">
                    Bars {selection.startBar + 1}.{selection.startStep + 1}–{selection.endBar + 1}.
                    {selection.endStep + 1}
                  </span>
                  <button
                    type="button"
                    className={styles.selectionClearBtn}
                    onClick={onDismissSelection}
                    aria-label="Clear selection"
                    title="Clear selection (Esc)"
                  >
                    ×
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
