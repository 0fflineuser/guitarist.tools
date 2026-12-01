import { describe, expect, it } from 'vitest';
import {
  clampSyncCompensationMs,
  computeCalibratedLatencyMs,
  estimateDefaultSyncCompensationMs,
} from './recordingSyncCalibration';

describe('recordingSyncCalibration', () => {
  it('estimates sensible default latency when WebKit omits output/input latency', () => {
    expect(estimateDefaultSyncCompensationMs(0, 0, undefined)).toBe(140);
    expect(estimateDefaultSyncCompensationMs(0.01, 0.04, 0.08)).toBe(130);
    expect(estimateDefaultSyncCompensationMs(0.01, 0.05, 0)).toBe(155);
  });

  it('computes robust median latency and rejects single outlier hits', () => {
    expect(computeCalibratedLatencyMs([142, 150, 146, 390])).toBe(146);
    expect(computeCalibratedLatencyMs([160, 170])).toBe(165);
    expect(computeCalibratedLatencyMs([-200, 900])).toBeNull();
  });

  it('clamps sync compensation values within safe bounds', () => {
    expect(clampSyncCompensationMs(-25)).toBe(0);
    expect(clampSyncCompensationMs(800)).toBe(450);
    expect(clampSyncCompensationMs(148.6)).toBe(149);
  });
});
