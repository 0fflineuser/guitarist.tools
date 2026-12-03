import { useId } from 'react';
import {
  formatSpeedRampSummary,
  formatSpeedRampValue,
  sanitizeSpeedRampConfig,
  type SpeedRampBounds,
  type SpeedRampConfig,
  type SpeedRampState,
} from '../../domain/speedRamp';
import styles from './SpeedRampControl.module.css';

const STEP_PRESETS_PERCENT = [2, 5, 10] as const;
const STEP_PRESETS_BPM = [2, 5, 10] as const;
const PASSES_PRESETS = [1, 2, 4, 8] as const;
const ACCURACY_GATE_PRESETS = [0, 75, 85, 90] as const;

export interface SpeedRampControlProps {
  readonly config: SpeedRampConfig;
  readonly state: SpeedRampState;
  readonly bounds: SpeedRampBounds;
  readonly passNoun: 'loops' | 'bars';
  readonly supportsAccuracyGate?: boolean;
  readonly disabled?: boolean;
  readonly onChangeConfig: (next: SpeedRampConfig) => void;
  readonly onResetRamp: () => void;
}

/**
 * Compact button that opens a tethered native Popover menu (`popover="auto"`) to configure
 * Auto-Speed Ramp / Skill Ladder practice: Start, Target, Step increment, Every N loops/bars,
 * optional accuracy gate, and quick Enable/Reset controls.
 */
export function SpeedRampControl({
  config,
  state,
  bounds,
  passNoun,
  supportsAccuracyGate = false,
  disabled = false,
  onChangeConfig,
  onResetRamp,
}: SpeedRampControlProps) {
  const popoverId = useId();
  const startId = useId();
  const targetId = useId();
  const stepPresets = bounds.unit === 'percent' ? STEP_PRESETS_PERCENT : STEP_PRESETS_BPM;
  const unitSuffix = bounds.unit === 'percent' ? '%' : ' BPM';
  const singularNoun = passNoun === 'loops' ? 'loop' : 'bar';

  const commit = (patch: Partial<SpeedRampConfig>) => {
    const merged = sanitizeSpeedRampConfig({ ...config, ...patch }, bounds);
    onChangeConfig(merged);
  };

  const buttonSummary = config.enabled
    ? formatSpeedRampSummary(config, state, bounds.unit)
    : 'Ramp';

  const stepProgressTag = config.enabled
    ? state.reachedTarget
      ? '✓'
      : `${state.passesAtCurrentStep}/${config.passesPerStep}`
    : null;

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={`${styles.triggerBtn} ${config.enabled ? styles.triggerBtnActive : ''}`}
        popoverTarget={popoverId}
        disabled={disabled}
        aria-pressed={config.enabled}
        title={
          config.enabled
            ? `Auto-Speed Ramp active (${formatSpeedRampValue(state.currentValue, bounds.unit)} → ${formatSpeedRampValue(config.targetValue, bounds.unit)}, +${config.stepValue}${unitSuffix} every ${config.passesPerStep} ${passNoun})`
            : 'Configure Auto-Speed Ramp skill ladder'
        }
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          trending_up
        </span>
        <span className="mono-tabular">{buttonSummary}</span>
        {stepProgressTag && (
          <span className={`${styles.progressTag} mono-tabular`}>{stepProgressTag}</span>
        )}
        <span className={`material-symbols-outlined ${styles.chevron}`} aria-hidden="true">
          expand_more
        </span>
      </button>

      <div
        id={popoverId}
        popover="auto"
        className={styles.popoverPanel}
        aria-label="Auto-Speed Ramp settings"
      >
        <div className={styles.panelHeader}>
          <div className={styles.panelTitleGroup}>
            <span className="material-symbols-outlined" aria-hidden="true">
              trending_up
            </span>
            <span className={styles.panelTitle}>Auto-Speed Ramp</span>
          </div>
          <button
            type="button"
            className={`${styles.statusChip} ${config.enabled ? styles.statusChipOn : ''}`}
            aria-pressed={config.enabled}
            onClick={() => commit({ enabled: !config.enabled })}
          >
            {config.enabled ? 'On' : 'Off'}
          </button>
        </div>

        <div className={styles.rangeGrid}>
          <label htmlFor={startId} className={styles.fieldBox}>
            <span className={styles.fieldLabel}>Start ({bounds.unit === 'percent' ? '%' : 'BPM'})</span>
            <input
              id={startId}
              type="number"
              min={bounds.min}
              max={bounds.max}
              step={1}
              className={`${styles.numInput} mono-tabular`}
              value={config.startValue}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) commit({ startValue: v });
              }}
            />
          </label>

          <label htmlFor={targetId} className={styles.fieldBox}>
            <span className={styles.fieldLabel}>Target ({bounds.unit === 'percent' ? '%' : 'BPM'})</span>
            <input
              id={targetId}
              type="number"
              min={config.startValue}
              max={bounds.max}
              step={1}
              className={`${styles.numInput} mono-tabular`}
              value={config.targetValue}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) commit({ targetValue: v });
              }}
            />
          </label>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionHead}>
            <span className={styles.sectionLabel}>Step increment</span>
            <span className={`${styles.sectionVal} mono-tabular`}>
              +{config.stepValue}
              {unitSuffix}
            </span>
          </div>
          <div className={styles.presetRow} role="group" aria-label="Step increment presets">
            {stepPresets.map((stepVal) => (
              <button
                key={stepVal}
                type="button"
                className={`${styles.presetBtn} mono-tabular`}
                aria-pressed={config.stepValue === stepVal}
                onClick={() => commit({ stepValue: stepVal })}
              >
                +{stepVal}
                {bounds.unit === 'percent' ? '%' : ''}
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={50}
              aria-label="Custom step increment"
              className={`${styles.inlineNum} mono-tabular`}
              value={config.stepValue}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 1) commit({ stepValue: v });
              }}
            />
          </div>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionHead}>
            <span className={styles.sectionLabel}>Ramp every</span>
            <span className={`${styles.sectionVal} mono-tabular`}>
              {config.passesPerStep} {config.passesPerStep === 1 ? singularNoun : passNoun}
            </span>
          </div>
          <div className={styles.presetRow} role="group" aria-label={`Ramp every N ${passNoun}`}>
            {PASSES_PRESETS.map((count) => (
              <button
                key={count}
                type="button"
                className={`${styles.presetBtn} mono-tabular`}
                aria-pressed={config.passesPerStep === count}
                onClick={() => commit({ passesPerStep: count })}
              >
                {count}
              </button>
            ))}
          </div>
        </div>

        {supportsAccuracyGate && (
          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionLabel}>Min accuracy to ramp</span>
              <span className={`${styles.sectionVal} mono-tabular`}>
                {config.minAccuracyPct === 0 ? 'Always' : `≥ ${config.minAccuracyPct}%`}
              </span>
            </div>
            <div className={styles.presetRow} role="group" aria-label="Minimum accuracy gate">
              {ACCURACY_GATE_PRESETS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  className={`${styles.presetBtn} mono-tabular`}
                  aria-pressed={config.minAccuracyPct === pct}
                  onClick={() => commit({ minAccuracyPct: pct })}
                >
                  {pct === 0 ? 'Any' : `${pct}%`}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className={styles.divider} />

        <div className={styles.footerRow}>
          <span className={`${styles.statusCopy} mono-tabular`}>
            {!config.enabled
              ? `Ready: ${formatSpeedRampValue(config.startValue, bounds.unit)} → ${formatSpeedRampValue(config.targetValue, bounds.unit)}`
              : state.reachedTarget
                ? `Target reached (${formatSpeedRampValue(state.currentValue, bounds.unit)})`
                : state.lastGateSkipped
                  ? `Hold ${formatSpeedRampValue(state.currentValue, bounds.unit)} (below ${config.minAccuracyPct}%)`
                  : `Now ${formatSpeedRampValue(state.currentValue, bounds.unit)} · ${state.passesAtCurrentStep}/${config.passesPerStep} ${passNoun}`}
          </span>
          <button
            type="button"
            className={styles.resetBtn}
            onClick={onResetRamp}
            title={`Reset speed back to ${formatSpeedRampValue(config.startValue, bounds.unit)}`}
          >
            Reset
          </button>
        </div>
      </div>
    </div>
  );
}
