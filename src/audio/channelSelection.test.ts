import { describe, expect, it } from 'vitest';
import {
  extractWorkletSample,
  findBetterGuitarInterfaceId,
  getWebChannelOptions,
  isValidWebChannelMode,
  selectChannelBuffer,
} from './channelSelection';

function makeMediaDevice(deviceId: string, label: string): MediaDeviceInfo {
  return {
    deviceId,
    label,
    kind: 'audioinput',
    groupId: '',
    toJSON: () => ({}),
  };
}

describe('Web Audio multi-channel selection (Focusrite & USB interfaces)', () => {
  it('captures Focusrite Scarlett Solo Input 2 (Hi-Z) at full amplitude in auto mode', () => {
    const ch1SilentMic = new Float32Array([0.0005, -0.0004, 0.0002, -0.0003]);
    const ch2Guitar = new Float32Array([0.35, -0.42, 0.38, -0.4]);

    const selected = selectChannelBuffer([ch1SilentMic, ch2Guitar], 'auto');
    expect(selected).toBe(ch2Guitar);
    expect(selected[1]).toBeCloseTo(-0.42, 5);
  });

  it('isolates Ch 2 guitar when a louder room/vocal mic is plugged into Ch 1', () => {
    const ch1LoudMic = new Float32Array([0.75, -0.7, 0.72, -0.68]);
    const ch2Guitar = new Float32Array([0.18, -0.2, 0.19, -0.17]);

    expect(selectChannelBuffer([ch1LoudMic, ch2Guitar], 'ch2')).toBe(ch2Guitar);
    expect(selectChannelBuffer([ch1LoudMic, ch2Guitar], 'ch1')).toBe(ch1LoudMic);
  });

  it('extracts Scarlett Solo Input 2 samples in auto and ch2 modes without halving', () => {
    const ch1 = new Float32Array([0.001, -0.001]);
    const ch2 = new Float32Array([-0.42, 0.51]);

    expect(extractWorkletSample([ch1, ch2], 0, 'auto')).toBeCloseTo(-0.42, 5);
    expect(extractWorkletSample([ch1, ch2], 1, 'auto')).toBeCloseTo(0.51, 5);
    expect(extractWorkletSample([ch1, ch2], 0, 'ch2')).toBeCloseTo(-0.42, 5);
    expect(extractWorkletSample([ch1, ch2], 0, 'ch1')).toBeCloseTo(0.001, 5);
  });

  it('supports Ch 3-4 Dry DI extraction on 4-channel interfaces', () => {
    const channels = [
      new Float32Array([0.1]),
      new Float32Array([0.1]),
      new Float32Array([0.002]),
      new Float32Array([-0.64]),
    ];

    expect(extractWorkletSample(channels, 0, 'ch3-4')).toBeCloseTo(-0.64, 5);
    expect(extractWorkletSample(channels, 0, 'ch4')).toBeCloseTo(-0.64, 5);
  });

  it('exposes Ch 1 and Ch 2 options for 2-channel interfaces and Ch 3-4 for 4-channel interfaces', () => {
    const twoChValues = getWebChannelOptions(2).map((o) => o.value);
    expect(twoChValues).toEqual(['auto', 'ch1', 'ch2', 'ch1-2']);

    const fourChValues = getWebChannelOptions(4).map((o) => o.value);
    expect(fourChValues).toEqual(['auto', 'ch1', 'ch2', 'ch1-2', 'ch3-4', 'ch3', 'ch4']);
  });

  it('validates persisted channel modes safely', () => {
    expect(isValidWebChannelMode('ch2')).toBe(true);
    expect(isValidWebChannelMode('auto')).toBe(true);
    expect(isValidWebChannelMode('invalid')).toBe(false);
    expect(isValidWebChannelMode(null)).toBe(false);
  });

  it('auto-upgrades from built-in laptop mic to Focusrite Scarlett or Clarett', () => {
    const devices = [
      makeMediaDevice('builtin-1', 'MacBook Pro Microphone'),
      makeMediaDevice('focusrite-1', 'Scarlett Solo 4th Gen'),
    ];
    expect(findBetterGuitarInterfaceId(devices, 'builtin-1')).toBe('focusrite-1');

    const clarettDevices = [
      makeMediaDevice('builtin-1', 'Built-in Microphone'),
      makeMediaDevice('clarett-1', 'Clarett+ 2Pre USB'),
    ];
    expect(findBetterGuitarInterfaceId(clarettDevices, 'builtin-1')).toBe('clarett-1');
  });

  it('does not override an already-selected guitar interface', () => {
    const devices = [
      makeMediaDevice('scarlett-1', 'Focusrite Scarlett 2i2 USB'),
      makeMediaDevice('am4-1', 'Fractal Audio Systems AM4'),
    ];
    expect(findBetterGuitarInterfaceId(devices, 'scarlett-1')).toBeNull();
  });
});
