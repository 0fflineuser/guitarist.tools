export interface NativeAudioDeviceInfo {
  name: string;
  channels: number;
  isDefault: boolean;
  isFractal: boolean;
}

export interface NativeAudioDeviceList {
  inputs: NativeAudioDeviceInfo[];
  outputs: NativeAudioDeviceInfo[];
  recommendedInput: string | null;
  recommendedOutput: string | null;
}

export interface HalLatencyReport {
  sampleRate: number;
  bufferFrames: number;
  bufferMs: number;
  inputDeviceName: string;
  outputDeviceName: string;
  inputChannels: number;
  outputChannels: number;
  inputDeviceLatencyFrames: number;
  inputStreamLatencyFrames: number;
  inputSafetyOffsetFrames: number;
  outputDeviceLatencyFrames: number;
  outputStreamLatencyFrames: number;
  outputSafetyOffsetFrames: number;
  inputTotalMs: number;
  outputTotalMs: number;
  roundTripHardwareMs: number;
}

export interface NativeEngineStatus {
  running: boolean;
  metronomePlaying: boolean;
  channelMode: string;
  fineTrimMs: number;
  hal: HalLatencyReport | null;
}

export interface LoopbackTestResult {
  success: boolean;
  message: string;
  pingsMs: number[];
  medianRttMs: number;
  jitterMs: number;
  halReportedRttMs: number;
  residualTrimMs: number;
}

export interface NativeFrameEvent {
  rms: number;
  peak: number;
  channelPeaks?: [number, number, number, number];
  audioTime: number;
}

export interface NativeAttackEvent {
  audioTime: number;
  rawAudioTime: number;
  strength: number;
}

export interface NativePitchEvent {
  midiNote: number;
  frequency: number;
  cents: number;
  clarity: number;
}

export interface NativeStepEvent {
  slotInBar: number;
  barIndex: number;
  audioTime: number;
  barStartTime: number;
  barDurationSec: number;
}

export type ClickSubdivision = '1/2' | '1/4' | '1/8' | '1/16';

export interface EngineStartConfig {
  inputDevice: string | null;
  outputDevice: string | null;
  bufferFrames: number;
  channelMode: string;
  bpm: number;
  threshold: number;
  soundType: string;
  fineTrimMs: number;
  clickSubdivision?: ClickSubdivision;
}

export interface EngineParamPatch {
  bpm?: number;
  threshold?: number;
  channelMode?: string;
  soundType?: string;
  fineTrimMs?: number;
  clickSubdivision?: ClickSubdivision;
}

/** Returns true when running inside the native Tauri Rust CoreAudio desktop application. */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

export async function listNativeAudioDevices(): Promise<NativeAudioDeviceList> {
  const invoke = await getInvoke();
  return invoke<NativeAudioDeviceList>('list_audio_devices');
}

export async function startNativeAudioEngine(config: EngineStartConfig): Promise<NativeEngineStatus> {
  const invoke = await getInvoke();
  return invoke<NativeEngineStatus>('start_audio_engine', { config });
}

export async function stopNativeAudioEngine(): Promise<void> {
  const invoke = await getInvoke();
  await invoke('stop_audio_engine');
}

export async function setNativeMetronomeRunning(playing: boolean): Promise<void> {
  const invoke = await getInvoke();
  await invoke('set_metronome_running', { playing });
}

export async function updateNativeAudioParams(patch: EngineParamPatch): Promise<void> {
  const invoke = await getInvoke();
  await invoke('update_audio_params', { patch });
}

export async function runNativeLoopbackTest(): Promise<LoopbackTestResult> {
  const invoke = await getInvoke();
  return invoke<LoopbackTestResult>('run_loopback_test');
}

export async function subscribeNativeAudioEvents(handlers: {
  onFrame?: (e: NativeFrameEvent) => void;
  onAttack?: (e: NativeAttackEvent) => void;
  onStep?: (e: NativeStepEvent) => void;
  onPitch?: (e: NativePitchEvent | null) => void;
}): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  const promises: Promise<() => void>[] = [];
  if (handlers.onFrame) {
    promises.push(listen<NativeFrameEvent>('rhythm:frame', (ev) => handlers.onFrame?.(ev.payload)));
  }
  if (handlers.onAttack) {
    promises.push(listen<NativeAttackEvent>('rhythm:attack', (ev) => handlers.onAttack?.(ev.payload)));
  }
  if (handlers.onStep) {
    promises.push(listen<NativeStepEvent>('rhythm:step', (ev) => handlers.onStep?.(ev.payload)));
  }
  if (handlers.onPitch) {
    promises.push(listen<NativePitchEvent | null>('rhythm:pitch', (ev) => handlers.onPitch?.(ev.payload)));
  }
  const unsubs = await Promise.all(promises);
  return () => {
    unsubs.forEach((fn) => fn());
  };
}
