import { useId, useRef } from 'react';
import {
  changeTuningStringCount,
  formatTuningNotesLowToHigh,
  getTuningConfigByPresetId,
  getTuningPresetsForStringCount,
  getTuningStringsLowToHigh,
  MAX_OPEN_STRING_MIDI,
  MIN_OPEN_STRING_MIDI,
  setTuningStringMidi,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import styles from './TabTuningControl.module.css';

export interface TabTuningControlProps {
  value: GuitarTuningConfig;
  onChange: (next: GuitarTuningConfig) => void;
  showLabel?: boolean;
}

/**
 * Compact inline 6/7/8-string & tuning selector for tab editors, players, and upload modals,
 * with a native Popover for optional per-string custom tuning.
 */
export function TabTuningControl({ value, onChange, showLabel = false }: TabTuningControlProps) {
  const popoverId = useId();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const presets = getTuningPresetsForStringCount(value.stringCount);
  const stringsLowToHigh = getTuningStringsLowToHigh(value);

  const togglePopover = () => {
    const el = popoverRef.current as
      | (HTMLDivElement & { togglePopover?: () => void })
      | null;
    el?.togglePopover?.();
  };

  return (
    <div className={styles.wrap}>
      <div className={styles.selectPair}>
        <label className={styles.inlineSelect}>
          {showLabel && <span>Strings</span>}
          <select
            value={value.stringCount}
            onChange={(e) => {
              const count = Number(e.target.value) as GuitarStringCount;
              onChange(changeTuningStringCount(value, count));
            }}
            aria-label="Guitar string count"
          >
            <option value={6}>6-Str</option>
            <option value={7}>7-Str</option>
            <option value={8}>8-Str</option>
          </select>
        </label>

        <label className={styles.inlineSelect}>
          {showLabel && <span>Tuning</span>}
          <select
            className={styles.presetSelect}
            value={value.presetId}
            onChange={(e) => {
              const preset = getTuningConfigByPresetId(e.target.value);
              if (preset) onChange(preset);
            }}
            aria-label="Tab guitar tuning"
          >
            {presets.map((preset) => {
              const notes = formatTuningNotesLowToHigh({
                stringCount: preset.stringCount,
                presetId: preset.id,
                midiNotes: preset.midiNotes,
              });
              return (
                <option key={preset.id} value={preset.id}>
                  {preset.name} ({notes})
                </option>
              );
            })}
            {value.presetId === 'custom' && (
              <option value="custom">Custom ({formatTuningNotesLowToHigh(value)})</option>
            )}
          </select>
        </label>

        <button
          type="button"
          className={`${styles.customBtn} ${value.presetId === 'custom' ? styles.customBtnActive : ''}`}
          onClick={togglePopover}
          title="Fine-tune individual strings"
          aria-label="Customize individual string pitches"
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            tune
          </span>
        </button>
      </div>

      <div ref={popoverRef} id={popoverId} popover="auto" className={styles.popover}>
        <div className={styles.popoverHead}>
          <div>
            <div className={styles.popoverTitle}>Custom Per-String Tuning ({value.stringCount}-String)</div>
            <div className={`${styles.popoverNotes} mono-tabular`}>{formatTuningNotesLowToHigh(value)}</div>
          </div>
          <button type="button" className={styles.customBtn} onClick={togglePopover}>
            Done
          </button>
        </div>

        <div className={styles.stringsRow}>
          {stringsLowToHigh.map((str) => (
            <div key={`${value.stringCount}-${str.stringIndex}`} className={styles.stringBox}>
              <span className={styles.stringOrd}>{str.name}</span>
              <span className={`${styles.stringPitch} mono-tabular`}>{str.label}</span>
              <div className={styles.stepper}>
                <button
                  type="button"
                  className={styles.stepBtn}
                  disabled={str.midi <= MIN_OPEN_STRING_MIDI}
                  aria-label={`Tune ${str.name} string down`}
                  onClick={() => onChange(setTuningStringMidi(value, str.stringIndex, str.midi - 1))}
                >
                  −
                </button>
                <button
                  type="button"
                  className={styles.stepBtn}
                  disabled={str.midi >= MAX_OPEN_STRING_MIDI}
                  aria-label={`Tune ${str.name} string up`}
                  onClick={() => onChange(setTuningStringMidi(value, str.stringIndex, str.midi + 1))}
                >
                  +
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
