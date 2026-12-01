import type { CSSProperties } from 'react';
import {
  changeTuningStringCount,
  DEFAULT_GUITAR_TUNING_CONFIG,
  formatTuningNotesLowToHigh,
  formatTuningShortName,
  getTuningConfigByPresetId,
  getTuningPresetsForStringCount,
  getTuningStringsLowToHigh,
  MAX_OPEN_STRING_MIDI,
  MIN_OPEN_STRING_MIDI,
  setTuningStringMidi,
  type GuitarStringCount,
} from '../../domain/tuning';
import { usePractice } from '../../state/store';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import styles from './GuitarTuningCard.module.css';

type StringCountKey = '6' | '7' | '8';

const STRING_COUNT_OPTIONS: readonly { value: StringCountKey; label: string }[] = [
  { value: '6', label: '6 Strings' },
  { value: '7', label: '7 Strings' },
  { value: '8', label: '8 Strings' },
];

/** Global Guitar Setup card in Settings for 6/7/8-string count, preset tuning, and per-string fine tuning. */
export function GuitarTuningCard() {
  const { data, setGuitarTuning } = usePractice();
  const tuning = data.guitarTuning;
  const presets = getTuningPresetsForStringCount(tuning.stringCount);
  const stringsLowToHigh = getTuningStringsLowToHigh(tuning);
  const isDefault =
    tuning.stringCount === DEFAULT_GUITAR_TUNING_CONFIG.stringCount &&
    tuning.presetId === DEFAULT_GUITAR_TUNING_CONFIG.presetId;

  const handleStringCountChange = (nextKey: StringCountKey) => {
    const nextCount = Number(nextKey) as GuitarStringCount;
    setGuitarTuning(changeTuningStringCount(tuning, nextCount));
  };

  const handlePresetChange = (presetId: string) => {
    const presetConfig = getTuningConfigByPresetId(presetId);
    if (presetConfig) setGuitarTuning(presetConfig);
  };

  return (
    <Card className={styles.card}>
      <div className={styles.headerRow}>
        <div>
          <h2 className={styles.title}>Guitar &amp; Tuning</h2>
          <p className={styles.subtitle}>
            Sets your global string count (6, 7, or 8 strings) and tuning across the Chromatic Tuner, CAGED Fretboard,
            Exercises, new Tabs, and PDF exports. Individual tabs can override this anytime.
          </p>
        </div>

        <SegmentedControl<StringCountKey>
          ariaLabel="Global guitar string count"
          value={String(tuning.stringCount) as StringCountKey}
          onChange={handleStringCountChange}
          options={STRING_COUNT_OPTIONS}
        />
      </div>

      <div className={styles.controlsRow}>
        <label className={styles.presetField}>
          <span>Tuning Preset</span>
          <select
            value={tuning.presetId}
            onChange={(e) => handlePresetChange(e.target.value)}
            aria-label="Global guitar tuning preset"
          >
            {presets.map((preset) => {
              const notes = formatTuningNotesLowToHigh({
                stringCount: preset.stringCount,
                presetId: preset.id,
                midiNotes: preset.midiNotes,
              });
              return (
                <option key={preset.id} value={preset.id}>
                  {preset.name} — {notes}
                </option>
              );
            })}
            {tuning.presetId === 'custom' && (
              <option value="custom">Custom — {formatTuningNotesLowToHigh(tuning)}</option>
            )}
          </select>
        </label>

        <div className={styles.summaryPill}>
          <span>Active:</span>
          <strong className="mono-tabular">
            {formatTuningShortName(tuning)} ({formatTuningNotesLowToHigh(tuning)})
          </strong>
        </div>

        <Button
          variant="ghost"
          size="sm"
          icon="restart_alt"
          disabled={isDefault}
          title={isDefault ? 'Already using 6-String Standard E' : 'Reset to 6-String Standard E'}
          onClick={() => setGuitarTuning(DEFAULT_GUITAR_TUNING_CONFIG)}
        >
          Reset Default
        </Button>
      </div>

      <div
        className={styles.stringsGrid}
        style={{ '--string-count': tuning.stringCount } as CSSProperties}
        role="group"
        aria-label="Per-string open pitch adjustments"
      >
        {stringsLowToHigh.map((str) => (
          <div key={`${tuning.stringCount}-${str.stringIndex}`} className={styles.stringTile}>
            <span className={styles.stringOrd}>{str.name}</span>
            <span className={`${styles.stringNote} mono-tabular`}>{str.label}</span>
            <div className={styles.stepper}>
              <button
                type="button"
                className={styles.stepBtn}
                disabled={str.midi <= MIN_OPEN_STRING_MIDI}
                aria-label={`Tune ${str.name} string down half step`}
                onClick={() => setGuitarTuning(setTuningStringMidi(tuning, str.stringIndex, str.midi - 1))}
              >
                −
              </button>
              <button
                type="button"
                className={styles.stepBtn}
                disabled={str.midi >= MAX_OPEN_STRING_MIDI}
                aria-label={`Tune ${str.name} string up half step`}
                onClick={() => setGuitarTuning(setTuningStringMidi(tuning, str.stringIndex, str.midi + 1))}
              >
                +
              </button>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
