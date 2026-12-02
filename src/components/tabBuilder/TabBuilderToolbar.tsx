import { useEffect, useRef } from 'react';
import type { TabMetronomeConfig } from '../../audio/guitarSynth';
import {
  DURATION_OPTIONS,
  type NoteDurationId,
  type SelectionSummary,
  type TabSelectionRange,
  type TabTechniqueId,
} from '../../domain/tabBuilder';
import type { TabBar, TabNote } from '../../domain/tabModel';
import { useStickyStuckState } from '../../utils/useStickyStuckState';
import { RigPresetPicker } from '../rig/RigPresetPicker';
import { MetronomePopoverControl } from '../tabs/MetronomePopoverControl';
import styles from './TabBuilder.module.css';

export interface TabBuilderToolbarProps {
  isPlaying: boolean;
  canStop: boolean;
  loopEnabled: boolean;
  metronome: TabMetronomeConfig;
  countInStatus: { beat: number; total: number } | null;
  bpm: number;
  isBarTempoOverride?: boolean;
  volume: number;
  invalidBarCount: number;
  activeDuration: NoteDurationId;
  activeNote: TabNote | null;
  activeColumnPm: boolean;
  activeBar: TabBar | null;
  selection: TabSelectionRange | null;
  selectionSummary: SelectionSummary | null;
  canUndo: boolean;
  canRedo: boolean;
  canvasId: string;
  onTogglePlay: () => void;
  onStop: () => void;
  onToggleLoop: () => void;
  onChangeMetronome: (next: TabMetronomeConfig) => void;
  onChangeBpm: (bpm: number) => void;
  onChangeVolume: (volume: number) => void;
  onJumpToInvalidBar: () => void;
  onChangeTimeSig: (beats: number) => void;
  onOpenPedalboard: () => void;
  onSelectDuration: (dur: NoteDurationId) => void;
  onToggleTechnique: (tech: TabTechniqueId) => void;
  onSetBendSemitones: (semitones: number) => void;
  onToggleTie: () => void;
  onClearSelectionOrNote: () => void;
  onDismissSelection: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

const BEND_PITCH_OPTIONS: readonly { semitones: number; label: string; title: string }[] = [
  { semitones: 1, label: '½', title: 'Half-step bend (½)' },
  { semitones: 2, label: '1', title: 'Full-step bend (1)' },
  { semitones: 3, label: '1½', title: '1½-step bend' },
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
 * Compact sticky notation & transport toolbar adhering to WAI-ARIA `role="toolbar"`
 * with native `focusgroup="toolbar wrap"`, progressive roving-tabindex fallback,
 * and state-aware flush-top sticky styling.
 */
export function TabBuilderToolbar({
  isPlaying,
  canStop,
  loopEnabled,
  metronome,
  countInStatus,
  bpm,
  isBarTempoOverride = false,
  volume,
  invalidBarCount,
  activeDuration,
  activeNote,
  activeColumnPm,
  activeBar,
  selection,
  selectionSummary,
  canUndo,
  canRedo,
  canvasId,
  onTogglePlay,
  onStop,
  onToggleLoop,
  onChangeMetronome,
  onChangeBpm,
  onChangeVolume,
  onJumpToInvalidBar,
  onChangeTimeSig,
  onOpenPedalboard,
  onSelectDuration,
  onToggleTechnique,
  onSetBendSemitones,
  onToggleTie,
  onClearSelectionOrNote,
  onDismissSelection,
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
          className={styles.toolbarRow}
          {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
        >
          {/* Transport Group */}
          <div role="group" aria-label="Playback transport" className={styles.toolGroup}>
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

            <label
              className={`${styles.inlineField} ${isBarTempoOverride ? styles.inlineFieldTempoActive : ''}`}
              title={
                isBarTempoOverride
                  ? `Active bar tempo (♩=${bpm} BPM) — updates automatically across tempo changes`
                  : 'Tempo in BPM'
              }
            >
              <span>BPM</span>
              <input
                type="number"
                min={40}
                max={260}
                value={bpm}
                onChange={(e) => onChangeBpm(Math.max(40, Math.min(260, Number(e.target.value) || 120)))}
                aria-label="Tempo BPM"
              />
            </label>

            <label className={styles.inlineSelect} title="Measure time signature">
              <span>Time</span>
              <select
                value={currentBeats}
                onChange={(e) => onChangeTimeSig(Number(e.target.value))}
                aria-label="Measure time signature"
              >
                <option value={4}>4/4</option>
                <option value={3}>3/4</option>
                <option value={5}>5/4</option>
                <option value={2}>2/4</option>
                <option value={6}>6/4</option>
              </select>
            </label>

            <RigPresetPicker
              onOpenEditor={onOpenPedalboard}
              editorButtonLabel="Rig"
              buttonClassName={styles.tbBtn}
            />
          </div>

          <span role="separator" aria-orientation="vertical" className={styles.tbSep} />

          {/* Note Duration Group */}
          <div role="group" aria-label="Note duration" className={styles.toolGroup}>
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
          </div>

          <span role="separator" aria-orientation="vertical" className={styles.tbSep} />

          {/* Technique & Articulation Group */}
          <div role="group" aria-label="Guitar techniques" className={styles.toolGroup}>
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
                    </div>
                  )}
                </span>
              );
            })}

            <button
              type="button"
              className={`${styles.tbBtn} ${styles.tbMono}`}
              aria-pressed={
                selection ? Boolean(selectionSummary?.allTied) : Boolean(activeNote?.tied)
              }
              onClick={onToggleTie}
              title={selection ? 'Toggle tie across selection (T)' : 'Tie note sustain (T)'}
            >
              ⌒ Tie
            </button>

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
          </div>

          <span role="separator" aria-orientation="vertical" className={styles.tbSep} />

          {/* Undo / Redo Group */}
          <div role="group" aria-label="History" className={styles.toolGroup}>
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
              title="Redo (Cmd/Ctrl+Shift+Z)"
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                redo
              </span>
            </button>
          </div>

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
      </div>
    </div>
  );
}
