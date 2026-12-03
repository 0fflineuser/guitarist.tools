export type SpeedRampUnit = 'percent' | 'bpm';

export interface SpeedRampBounds {
  readonly min: number;
  readonly max: number;
  readonly unit: SpeedRampUnit;
}

export interface SpeedRampConfig {
  readonly enabled: boolean;
  readonly startValue: number;
  readonly targetValue: number;
  readonly stepValue: number;
  readonly passesPerStep: number;
  /** Optional minimum accuracy % (0 disables the accuracy gate). */
  readonly minAccuracyPct: number;
}

export interface SpeedRampState {
  readonly currentValue: number;
  readonly passesAtCurrentStep: number;
  readonly totalStepsAdvanced: number;
  readonly reachedTarget: boolean;
  readonly lastGateSkipped: boolean;
}

export interface SpeedRampAdvanceResult {
  readonly state: SpeedRampState;
  readonly nextValue: number;
  readonly stepped: boolean;
}

export const TAB_SPEED_RAMP_BOUNDS: SpeedRampBounds = {
  min: 25,
  max: 150,
  unit: 'percent',
};

export const SONG_SPEED_RAMP_BOUNDS: SpeedRampBounds = {
  min: 50,
  max: 150,
  unit: 'percent',
};

export const GALLOP_BPM_RAMP_BOUNDS: SpeedRampBounds = {
  min: 40,
  max: 240,
  unit: 'bpm',
};

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function createDefaultPercentRampConfig(
  bounds: SpeedRampBounds = TAB_SPEED_RAMP_BOUNDS,
): SpeedRampConfig {
  return sanitizeSpeedRampConfig(
    {
      enabled: false,
      startValue: 70,
      targetValue: 100,
      stepValue: 5,
      passesPerStep: 2,
      minAccuracyPct: 0,
    },
    bounds,
  );
}

export function createDefaultBpmRampConfig(
  currentBpm: number,
  bounds: SpeedRampBounds = GALLOP_BPM_RAMP_BOUNDS,
): SpeedRampConfig {
  const start = clampInt(currentBpm, bounds.min, Math.max(bounds.min, bounds.max - 10));
  const target = clampInt(start + 30, start, bounds.max);
  return sanitizeSpeedRampConfig(
    {
      enabled: false,
      startValue: start,
      targetValue: target,
      stepValue: 5,
      passesPerStep: 4,
      minAccuracyPct: 0,
    },
    bounds,
  );
}

/**
 * Clamps all config fields into valid bounds and guarantees `targetValue >= startValue`.
 */
export function sanitizeSpeedRampConfig(
  config: SpeedRampConfig,
  bounds: SpeedRampBounds,
): SpeedRampConfig {
  const startValue = clampInt(config.startValue, bounds.min, bounds.max);
  const targetValue = Math.max(startValue, clampInt(config.targetValue, bounds.min, bounds.max));
  const stepValue = clampInt(config.stepValue, 1, Math.max(1, bounds.max - bounds.min));
  const passesPerStep = clampInt(config.passesPerStep, 1, 32);
  const minAccuracyPct = clampInt(config.minAccuracyPct, 0, 100);

  return {
    enabled: Boolean(config.enabled),
    startValue,
    targetValue,
    stepValue,
    passesPerStep,
    minAccuracyPct,
  };
}

export function createInitialSpeedRampState(
  config: SpeedRampConfig,
  bounds: SpeedRampBounds,
): SpeedRampState {
  const safe = sanitizeSpeedRampConfig(config, bounds);
  return {
    currentValue: safe.startValue,
    passesAtCurrentStep: 0,
    totalStepsAdvanced: 0,
    reachedTarget: safe.startValue >= safe.targetValue,
    lastGateSkipped: false,
  };
}

/**
 * Evaluates completion of one loop pass or practice bar and advances the skill ladder
 * when `passesPerStep` qualifying passes have completed.
 */
export function advanceSpeedRampOnPass(
  rawConfig: SpeedRampConfig,
  state: SpeedRampState,
  bounds: SpeedRampBounds,
  passAccuracyPct?: number | null,
): SpeedRampAdvanceResult {
  const config = sanitizeSpeedRampConfig(rawConfig, bounds);
  const curVal = clampInt(state.currentValue, bounds.min, bounds.max);

  if (!config.enabled) {
    return {
      state: { ...state, currentValue: curVal, lastGateSkipped: false },
      nextValue: curVal,
      stepped: false,
    };
  }

  if (curVal >= config.targetValue) {
    return {
      state: {
        ...state,
        currentValue: config.targetValue,
        reachedTarget: true,
        lastGateSkipped: false,
      },
      nextValue: config.targetValue,
      stepped: false,
    };
  }

  if (
    config.minAccuracyPct > 0 &&
    typeof passAccuracyPct === 'number' &&
    Number.isFinite(passAccuracyPct) &&
    passAccuracyPct < config.minAccuracyPct
  ) {
    return {
      state: {
        ...state,
        currentValue: curVal,
        passesAtCurrentStep: 0,
        reachedTarget: false,
        lastGateSkipped: true,
      },
      nextValue: curVal,
      stepped: false,
    };
  }

  const nextPasses = state.passesAtCurrentStep + 1;
  if (nextPasses < config.passesPerStep) {
    return {
      state: {
        ...state,
        currentValue: curVal,
        passesAtCurrentStep: nextPasses,
        reachedTarget: false,
        lastGateSkipped: false,
      },
      nextValue: curVal,
      stepped: false,
    };
  }

  const nextValue = Math.min(config.targetValue, curVal + config.stepValue);
  const stepped = nextValue > curVal;
  return {
    state: {
      currentValue: nextValue,
      passesAtCurrentStep: 0,
      totalStepsAdvanced: state.totalStepsAdvanced + (stepped ? 1 : 0),
      reachedTarget: nextValue >= config.targetValue,
      lastGateSkipped: false,
    },
    nextValue,
    stepped,
  };
}

export function formatSpeedRampValue(value: number, unit: SpeedRampUnit): string {
  return unit === 'percent' ? `${Math.round(value)}%` : `${Math.round(value)} BPM`;
}

export function formatSpeedRampSummary(
  config: SpeedRampConfig,
  state: SpeedRampState,
  unit: SpeedRampUnit,
): string {
  if (unit === 'percent') {
    return `${Math.round(state.currentValue)}→${Math.round(config.targetValue)}%`;
  }
  return `${Math.round(state.currentValue)}→${Math.round(config.targetValue)}`;
}
