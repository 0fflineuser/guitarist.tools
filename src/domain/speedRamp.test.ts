import { describe, expect, it } from 'vitest';
import {
  advanceSpeedRampOnPass,
  createDefaultBpmRampConfig,
  createDefaultPercentRampConfig,
  createInitialSpeedRampState,
  GALLOP_BPM_RAMP_BOUNDS,
  sanitizeSpeedRampConfig,
  TAB_SPEED_RAMP_BOUNDS,
} from './speedRamp';

describe('speedRamp domain', () => {
  it('sanitizes out-of-range bounds and enforces targetValue >= startValue', () => {
    const safe = sanitizeSpeedRampConfig(
      {
        enabled: true,
        startValue: 110,
        targetValue: 80,
        stepValue: 0,
        passesPerStep: -2,
        minAccuracyPct: 140,
      },
      TAB_SPEED_RAMP_BOUNDS,
    );
    expect(safe.startValue).toBe(110);
    expect(safe.targetValue).toBe(110);
    expect(safe.stepValue).toBe(1);
    expect(safe.passesPerStep).toBe(1);
    expect(safe.minAccuracyPct).toBe(100);
  });

  it('ramps percentage speed cleanly every N passes and clamps at targetValue', () => {
    const config = {
      ...createDefaultPercentRampConfig(TAB_SPEED_RAMP_BOUNDS),
      enabled: true,
      startValue: 70,
      targetValue: 82,
      stepValue: 10,
      passesPerStep: 2,
    };
    let state = createInitialSpeedRampState(config, TAB_SPEED_RAMP_BOUNDS);
    expect(state.currentValue).toBe(70);

    // Pass 1: stays at 70%, 1/2 passes
    let res = advanceSpeedRampOnPass(config, state, TAB_SPEED_RAMP_BOUNDS);
    state = res.state;
    expect(res.stepped).toBe(false);
    expect(res.nextValue).toBe(70);
    expect(state.passesAtCurrentStep).toBe(1);

    // Pass 2: bumps to 80%
    res = advanceSpeedRampOnPass(config, state, TAB_SPEED_RAMP_BOUNDS);
    state = res.state;
    expect(res.stepped).toBe(true);
    expect(res.nextValue).toBe(80);
    expect(state.passesAtCurrentStep).toBe(0);
    expect(state.reachedTarget).toBe(false);

    // Pass 3: stays at 80%
    res = advanceSpeedRampOnPass(config, state, TAB_SPEED_RAMP_BOUNDS);
    state = res.state;
    expect(res.stepped).toBe(false);

    // Pass 4: bumps and clamps at 82%
    res = advanceSpeedRampOnPass(config, state, TAB_SPEED_RAMP_BOUNDS);
    state = res.state;
    expect(res.stepped).toBe(true);
    expect(res.nextValue).toBe(82);
    expect(state.reachedTarget).toBe(true);

    // Pass 5: stays clamped at 82%
    res = advanceSpeedRampOnPass(config, state, TAB_SPEED_RAMP_BOUNDS);
    expect(res.stepped).toBe(false);
    expect(res.nextValue).toBe(82);
  });

  it('respects the optional minAccuracyPct gate when pass accuracy is provided', () => {
    const config = {
      ...createDefaultBpmRampConfig(120, GALLOP_BPM_RAMP_BOUNDS),
      enabled: true,
      startValue: 120,
      targetValue: 140,
      stepValue: 5,
      passesPerStep: 1,
      minAccuracyPct: 85,
    };
    let state = createInitialSpeedRampState(config, GALLOP_BPM_RAMP_BOUNDS);

    // Below gate -> holds at 120 BPM
    let res = advanceSpeedRampOnPass(config, state, GALLOP_BPM_RAMP_BOUNDS, 72);
    state = res.state;
    expect(res.stepped).toBe(false);
    expect(res.nextValue).toBe(120);
    expect(state.lastGateSkipped).toBe(true);

    // Meets gate -> advances to 125 BPM
    res = advanceSpeedRampOnPass(config, state, GALLOP_BPM_RAMP_BOUNDS, 91);
    state = res.state;
    expect(res.stepped).toBe(true);
    expect(res.nextValue).toBe(125);
    expect(state.lastGateSkipped).toBe(false);
  });

  it('does nothing when disabled', () => {
    const config = createDefaultPercentRampConfig(TAB_SPEED_RAMP_BOUNDS);
    const state = createInitialSpeedRampState(config, TAB_SPEED_RAMP_BOUNDS);
    const res = advanceSpeedRampOnPass(config, state, TAB_SPEED_RAMP_BOUNDS, 100);
    expect(res.stepped).toBe(false);
    expect(res.nextValue).toBe(config.startValue);
  });
});
