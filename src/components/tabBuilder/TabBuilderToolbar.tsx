import { useEffect, useRef, type RefObject } from 'react';
import type { TabLoopRange, TabMetronomeConfig } from '../../audio/guitarSynth';
import {
  DURATION_OPTIONS,
  type NoteDurationId,
  type SelectionSummary,
  type TabSelectionRange,
  type TabTechniqueId,
} from '../../domain/tabBuilder';
import type { TabBar, TabNote } from '../../domain/tabModel';
import { RigPresetPicker } from '../rig/RigPresetPicker';
import { MetronomePopoverControl } from '../tabs/MetronomePopoverControl';
import styles from './TabBuilder.module.css';

export interface TabBuilderToolbarProps {
  isPlaying: boolean;
  canStop: boolean;
  loopEnabled: boolean;
  loopRange: TabLoopRange | null;
  isLoopPinned: boolean;
  metronome: TabMetronomeConfig;
  countInStatus: { beat: number; total: number } | null;
  bpm: number;
  activeDuration: NoteDurationId;
  activeNote: TabNote | null;
  activeColumnPm: boolean;
  activeBar: TabBar | null;
  selection: TabSelectionRange | null;
  selectionSummary: SelectionSummary | null;
  canUndo: boolean;
  canRedo: boolean;
  canvasId: string;
  sectionInputRef: RefObject<HTMLInputElement | null>;
  onTogglePlay: () => void;
  onStop: () => void;
  onToggleLoop: () => void;
  onPinSelectionAsLoop: () => void;
  onClearPinnedLoop: () => void;
  onChangeMetronome: (next: TabMetronomeConfig) => void;
  onChangeBpm: (bpm: number) => void;
  onOpenPedalboard: () => void;
  onSelectDuration: (dur: NoteDurationId) => void;
  onToggleTechnique: (tech: TabTechniqueId) => void;
  onToggleTie: () => void;
  onClearSelectionOrNote: () => void;
  onDismissSelection: () => void;
  onAddMeasure: () => void;
  onDuplicateMeasure: () => void;
  onDeleteMeasure: () => void;
  onChangeTimeSig: (beats: number) => void;
  onChangeGrid: (stepsPerBeat: 2 | 4) => void;
  onChangeSection: (section: string) => void;
  onUndo: () => void;
  onRedo: () => void;
}

const TECHNIQUES: readonly { id: TabTechniqueId; label: string; title: string }[] = [
  { id: 'h', label: 'H', title: 'Hammer-on (H)' },
  { id: 'p', label: 'P', title: 'Pull-off (P)' },
  { id: 'b', label: 'Bend', title: 'Bend (B)' },
  { id: 's', label: 'Slide', title: 'Slide (S)' },
  { id: 'v', label: 'Vib', title: 'Vibrato (V)' },
  { id: 'pm', label: 'P.M.', title: 'Palm Mute (M)' },
];

/**
 * Guitar-Pro-inspired notation & transport toolbar adhering to WAI-ARIA `role="toolbar"`
 * with native `focusgroup="toolbar wrap"` and progressive roving-tabindex fallback.
 * Supports single-note editing AND batch group actions over drag-selected note ranges.
 */
export function TabBuilderToolbar({
  isPlaying,
  canStop,
  loopEnabled,
  loopRange,
  isLoopPinned,
  metronome,
  countInStatus,
  bpm,
  activeDuration,
  activeNote,
  activeColumnPm,
  activeBar,
  selection,
  selectionSummary,
  canUndo,
  canRedo,
  canvasId,
  sectionInputRef,
  onTogglePlay,
  onStop,
  onToggleLoop,
  onPinSelectionAsLoop,
  onClearPinnedLoop,
  onChangeMetronome,
  onChangeBpm,
  onOpenPedalboard,
  onSelectDuration,
  onToggleTechnique,
  onToggleTie,
  onClearSelectionOrNote,
  onDismissSelection,
  onAddMeasure,
  onDuplicateMeasure,
  onDeleteMeasure,
  onChangeTimeSig,
  onChangeGrid,
  onChangeSection,
  onUndo,
  onRedo,
}: TabBuilderToolbarProps) {
  const toolbarRef = useRef<HTMLDivElement | null>(null);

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
  const currentStepsPerBeat: 2 | 4 =
    activeBar && Math.round(activeBar.stepsPerBar / currentBeats) >= 4 ? 4 : 2;
  const activeBarNum = activeBar ? activeBar.barNumber ?? activeBar.index + 1 : 1;

  return (
    <div className={styles.toolbarStickyHost}>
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

          <label className={styles.inlineField} title="Tempo in BPM">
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
              <button
                key={tech.id}
                type="button"
                className={`${styles.tbBtn} ${styles.tbMono}`}
                aria-pressed={pressed}
                onClick={() => onToggleTechnique(tech.id)}
                title={selection ? `Apply ${tech.title} to selection` : tech.title}
              >
                {tech.label}
              </button>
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
      </div>

      {/* Measure Properties, Bar Label & Active Selection Pill */}
      <div className={styles.measureBarRow}>
        <div className={styles.measureControls}>
          <span className={`${styles.barTag} mono-tabular`}>Bar {activeBarNum}</span>

          <label className={styles.inlineSectionInput}>
            <span>Label</span>
            <input
              ref={sectionInputRef}
              type="text"
              value={activeBar?.section ?? ''}
              placeholder="e.g. Riff A, Verse, Solo"
              onChange={(e) => onChangeSection(e.target.value)}
              aria-label={`Bar ${activeBarNum} custom label`}
            />
          </label>

          <label className={styles.inlineSelect}>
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

          <label className={styles.inlineSelect}>
            <span>Grid</span>
            <select
              value={currentStepsPerBeat}
              onChange={(e) => onChangeGrid(Number(e.target.value) === 4 ? 4 : 2)}
              aria-label="Measure rhythmic grid"
            >
              <option value={2}>8th</option>
              <option value={4}>16th</option>
            </select>
          </label>

          <button
            type="button"
            className={styles.miniBtn}
            onClick={onAddMeasure}
            title="Insert measure after current bar"
          >
            + Bar
          </button>
          <button
            type="button"
            className={styles.miniBtn}
            onClick={onDuplicateMeasure}
            title="Duplicate current bar"
          >
            Duplicate
          </button>
          <button
            type="button"
            className={styles.miniBtn}
            onClick={onDeleteMeasure}
            title="Delete current bar"
          >
            Delete Bar
          </button>
        </div>

        <div className={styles.statusPills}>
          {loopEnabled && loopRange && (
            <div className={styles.loopPill} role="status">
              <span className="material-symbols-outlined" aria-hidden="true">
                repeat
              </span>
              <span className="mono-tabular">
                Loop {loopRange.startBar + 1}.{loopRange.startStep + 1} → {loopRange.endBar + 1}.
                {loopRange.endStep + 1}
              </span>
              {isLoopPinned && (
                <button
                  type="button"
                  className={styles.selectionClearBtn}
                  onClick={onClearPinnedLoop}
                  aria-label="Clear pinned loop region"
                  title="Clear pinned loop region"
                >
                  ×
                </button>
              )}
            </div>
          )}

          {selection && (
            <div className={styles.selectionPill} role="status">
              <span className="mono-tabular">
                Selected: Bar {selection.startBar + 1}.{selection.startStep + 1} → Bar{' '}
                {selection.endBar + 1}.{selection.endStep + 1} ({selectionSummary?.noteCount ?? 0}{' '}
                {(selectionSummary?.noteCount ?? 0) === 1 ? 'note' : 'notes'})
              </span>
              <button
                type="button"
                className={styles.pinLoopBtn}
                onClick={onPinSelectionAsLoop}
                title="Pin this selection as the active loop region so you can edit notes while looping"
              >
                Pin Loop
              </button>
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

          {!(loopEnabled && loopRange) && !selection && (
            <span className={styles.statusIdleHint}>
              Drag across steps to select &amp; loop a region · Right-click a bar for bar actions
            </span>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
