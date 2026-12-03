import { describe, expect, it } from 'vitest';
import { createBendPrompt, midiToFrequencyHz } from './bending';
import {
  BEND_CURVE_SHAPES,
  BendCurveTracker,
  evaluateBendCurveTarget,
  sampleBendCurveProfile,
} from './bendCurve';

function makeFullBendPrompt() {
  return createBendPrompt({
    mode: 'curve',
    intervalId: 'full',
    stringFilter: 2,
    random: () => 0.5,
  });
}

describe('evaluateBendCurveTarget', () => {
  it('starts at 0 and holds at targetCents for bend-hold', () => {
    expect(evaluateBendCurveTarget('bend-hold', 0, 200).targetCents).toBeCloseTo(0, 3);
    expect(evaluateBendCurveTarget('bend-hold', 0.25, 200).targetCents).toBeCloseTo(100, 1);
    expect(evaluateBendCurveTarget('bend-hold', 0.6, 200).targetCents).toBeCloseTo(200, 3);
    expect(evaluateBendCurveTarget('bend-hold', 1, 200).targetCents).toBeCloseTo(200, 3);
  });

  it('rises to targetCents and returns smoothly to 0 for bend-release', () => {
    expect(evaluateBendCurveTarget('bend-release', 0, 200).targetCents).toBeCloseTo(0, 3);
    expect(evaluateBendCurveTarget('bend-release', 0.45, 200).targetCents).toBeCloseTo(200, 3);
    expect(evaluateBendCurveTarget('bend-release', 0.92, 200).targetCents).toBeCloseTo(0, 3);
  });

  it('starts already bent and falls to 0 for pre-bend-release', () => {
    expect(evaluateBendCurveTarget('pre-bend-release', 0, 200).targetCents).toBeCloseTo(200, 3);
    expect(evaluateBendCurveTarget('pre-bend-release', 0.2, 200).targetCents).toBeCloseTo(200, 3);
    expect(evaluateBendCurveTarget('pre-bend-release', 0.85, 200).targetCents).toBeCloseTo(0, 3);
  });

  it('oscillates symmetrically around targetCents in vibrato shape', () => {
    const pts = sampleBendCurveProfile('vibrato', 200, 120).filter((p) => p.t >= 0.42);
    const min = Math.min(...pts.map((p) => p.targetCents));
    const max = Math.max(...pts.map((p) => p.targetCents));
    expect(min).toBeLessThan(185);
    expect(max).toBeGreaterThan(215);
  });

  it('exposes all 4 curve shapes with positive durations', () => {
    expect(BEND_CURVE_SHAPES).toHaveLength(4);
    for (const spec of BEND_CURVE_SHAPES) {
      expect(spec.defaultDurationMs).toBeGreaterThan(1500);
    }
  });
});

describe('BendCurveTracker', () => {
  it('auto-triggers on base pitch and passes when pitch follows bend-release closely', () => {
    const prompt = makeFullBendPrompt();
    const durationMs = 2000;
    const tracker = new BendCurveTracker(prompt, 'bend-release', 15, durationMs);
    const baseHz = midiToFrequencyHz(prompt.baseMidi);

    let lastSnap = tracker.getSnapshot();
    expect(lastSnap.status).toBe('ready');

    for (let i = 0; i <= 25; i++) {
      const nowMs = 1000 + (i / 25) * durationMs;
      const targetCents = evaluateBendCurveTarget('bend-release', i / 25, prompt.targetCents).targetCents;
      const playedHz = baseHz * Math.pow(2, (targetCents + 2) / 1200);
      lastSnap = tracker.update(playedHz, nowMs);
    }

    expect(lastSnap.status).toBe('complete');
    expect(lastSnap.justCompleted).toBe(true);
    expect(lastSnap.passed).toBe(true);
    expect(lastSnap.accuracyPct).toBe(100);
    expect(lastSnap.rmsErrorCents).toBeLessThan(5);
  });

  it('fails the sweep when guitarist stays flat at base note instead of bending', () => {
    const prompt = makeFullBendPrompt();
    const durationMs = 2000;
    const tracker = new BendCurveTracker(prompt, 'bend-hold', 15, durationMs);
    const baseHz = midiToFrequencyHz(prompt.baseMidi);

    let lastSnap = tracker.getSnapshot();
    for (let i = 0; i <= 20; i++) {
      lastSnap = tracker.update(baseHz, 500 + (i / 20) * durationMs);
    }

    expect(lastSnap.status).toBe('complete');
    expect(lastSnap.passed).toBe(false);
    expect(lastSnap.accuracyPct).toBeLessThan(40);
    expect(lastSnap.avgSignedErrorCents).toBeLessThan(-100);
  });

  it('waits for pre-bent pitch before auto-triggering in pre-bend-release mode', () => {
    const prompt = makeFullBendPrompt();
    const tracker = new BendCurveTracker(prompt, 'pre-bend-release', 15, 2000);
    const baseHz = midiToFrequencyHz(prompt.baseMidi);
    const targetHz = midiToFrequencyHz(prompt.targetMidiExact);

    // Playing unbent base note should NOT trigger a pre-bend sweep
    const before = tracker.update(baseHz, 100);
    expect(before.status).toBe('ready');

    // Playing pre-bent target note auto-triggers tracking
    const triggered = tracker.update(targetHz, 200);
    expect(triggered.status).toBe('tracking');
    expect(triggered.inCorridor).toBe(true);
  });
});
