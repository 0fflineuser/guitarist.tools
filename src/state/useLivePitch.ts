import { useEffect, useRef, useState } from 'react';
import { NOTES } from '../domain/music';
import {
  isTauriRuntime,
  listNativeAudioDevices,
  loadNativeAudioPrefs,
  startNativeAudioEngine,
  stopNativeAudioEngine,
  subscribeNativeAudioEvents,
} from '../audio/nativeRhythmBridge';
import { tunerEngine } from '../audio/tunerEngine';

export interface LivePitchState {
  isConnecting: boolean;
  isListening: boolean;
  midiNote: number | null;
  noteName: string | null;
  frequency: number;
  cents: number;
  driverLabel: string | null;
  inputLatencyMs: number;
  error: string | null;
}

export interface LivePitchCallbacks {
  onPitchSample?: (midiNote: number, compensatedAtMs: number, frequencyHz: number) => void;
  onPickOnset?: (compensatedAtMs: number, peak: number) => void;
}

const IDLE_STATE: LivePitchState = {
  isConnecting: false,
  isListening: false,
  midiNote: null,
  noteName: null,
  frequency: 0,
  cents: 0,
  driverLabel: null,
  inputLatencyMs: 0,
  error: null,
};

function formatWebDriverLabel(deviceLabel: string | null): string {
  if (!deviceLabel) return 'Web Audio Mic (getUserMedia)';
  const compact = deviceLabel.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*/gi, '').trim();
  return `Web Audio · ${compact.length > 26 ? `${compact.slice(0, 25)}…` : compact}`;
}

/**
 * Unified real-time guitar pitch & onset hook: connects directly at the CoreAudio driver
 * level to your Fractal AM4 (32-frame buffer, Ch 3-4 Dry DI, HAL latency telemetry) inside
 * the desktop app, and falls back seamlessly to browser `getUserMedia` (`tunerEngine`) on web
 * or if the native driver fails to initialize.
 */
export function useLivePitch(enabled: boolean, callbacks?: LivePitchCallbacks): LivePitchState {
  const [state, setState] = useState<LivePitchState>(IDLE_STATE);
  const cbRef = useRef<LivePitchCallbacks | undefined>(callbacks);

  useEffect(() => {
    cbRef.current = callbacks;
  });

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let cancelled = false;
    let releaseWebFallback: (() => void) | null = null;

    const startWebAudioFallback = () => {
      if (cancelled || releaseWebFallback) return;

      const syncFromTuner = () => {
        if (cancelled) return;
        const snap = tunerEngine.getSnapshot();
        const pitch = snap.pitch;
        if (pitch) {
          cbRef.current?.onPitchSample?.(pitch.midiNote, performance.now() - 28, pitch.frequency);
        }
        const name = pitch
          ? `${NOTES[((pitch.midiNote % 12) + 12) % 12] ?? ''}${Math.floor(pitch.midiNote / 12) - 1}`
          : null;
        setState({
          isConnecting: snap.status === 'connecting',
          isListening: snap.status === 'connected',
          midiNote: pitch?.midiNote ?? null,
          noteName: name,
          frequency: pitch ? Math.round(pitch.frequency * 10) / 10 : 0,
          cents: pitch ? Math.round(pitch.cents * 10) / 10 : 0,
          driverLabel: formatWebDriverLabel(snap.activeDeviceLabel),
          inputLatencyMs: 22,
          error: snap.error,
        });
      };

      const unsubPitch = tunerEngine.subscribe(syncFromTuner);
      const unsubOnset = tunerEngine.subscribeOnset((atMs, strength) => {
        if (!cancelled) cbRef.current?.onPickOnset?.(atMs, strength);
      });
      const releaseLease = tunerEngine.acquire();
      syncFromTuner();

      releaseWebFallback = () => {
        unsubPitch();
        unsubOnset();
        releaseLease();
      };
    };

    if (isTauriRuntime()) {
      let unsubEvents: (() => void) | null = null;
      let startedByUs = false;

      const bootNative = async () => {
        setState((prev) => ({ ...prev, isConnecting: true, error: null }));
        try {
          const list = await listNativeAudioDevices();
          if (cancelled) return;
          const prefs = loadNativeAudioPrefs();
          const hasSavedIn = prefs.inputDevice && list.inputs.some((d) => d.name === prefs.inputDevice);
          const hasSavedOut = prefs.outputDevice && list.outputs.some((d) => d.name === prefs.outputDevice);
          const recIn = (hasSavedIn ? prefs.inputDevice : null) ?? list.recommendedInput ?? list.inputs[0]?.name ?? null;
          const recOut = (hasSavedOut ? prefs.outputDevice : null) ?? list.recommendedOutput ?? list.outputs[0]?.name ?? null;
          const inMeta = list.inputs.find((d) => d.name === recIn);
          const chMode =
            prefs.channelMode !== 'auto'
              ? prefs.channelMode
              : inMeta?.isFractal && inMeta.channels >= 3
                ? 'ch3-4'
                : 'auto';

          // Cross-platform low-latency native audio (CoreAudio / WASAPI / ALSA) for any interface or amp modeler
          const status = await startNativeAudioEngine({
            inputDevice: recIn,
            outputDevice: recOut,
            bufferFrames: 32,
            channelMode: chMode,
            bpm: 120,
            threshold: 0.014,
            soundType: 'woodblock',
            fineTrimMs: 0,
          });
          if (cancelled) {
            void stopNativeAudioEngine();
            return;
          }
          startedByUs = true;

          const inputLatencyMs = status.hal?.inputTotalMs ?? 4.0;
          // Half of the 1536-sample YIN window (~16ms) + HAL hardware input latency
          const pitchCompMs = inputLatencyMs + 16;
          const rawDev = status.hal?.inputDeviceName ?? recIn ?? (status.hal?.driverBackend ?? 'Native Audio');
          const shortDev = rawDev.length > 26 ? `${rawDev.slice(0, 25)}…` : rawDev;
          const bufFrames = status.hal?.bufferFrames ?? 32;
          const chTag = chMode === 'auto' ? 'Auto' : chMode.toUpperCase();
          const driverLabel = `${shortDev} (${chTag}) · ${bufFrames}f · ${inputLatencyMs.toFixed(1)}ms`;

          const unsub = await subscribeNativeAudioEvents({
            onAttack: (attack) => {
              if (cancelled) return;
              cbRef.current?.onPickOnset?.(performance.now() - inputLatencyMs, attack.strength);
            },
            onPitch: (pitch) => {
              if (cancelled) return;
              if (!pitch) {
                setState((prev) =>
                  prev.midiNote === null
                    ? prev
                    : { ...prev, midiNote: null, noteName: null, frequency: 0, cents: 0 },
                );
                return;
              }
              cbRef.current?.onPitchSample?.(
                pitch.midiNote,
                performance.now() - pitchCompMs,
                pitch.frequency,
              );
              const name = `${NOTES[((pitch.midiNote % 12) + 12) % 12] ?? ''}${Math.floor(pitch.midiNote / 12) - 1}`;
              setState({
                isConnecting: false,
                isListening: true,
                midiNote: pitch.midiNote,
                noteName: name,
                frequency: pitch.frequency,
                cents: pitch.cents,
                driverLabel,
                inputLatencyMs,
                error: null,
              });
            },
          });
          if (cancelled) {
            unsub();
            return;
          }
          unsubEvents = unsub;

          setState((prev) => ({
            ...prev,
            isConnecting: false,
            isListening: true,
            driverLabel,
            inputLatencyMs,
          }));
        } catch {
          if (cancelled) return;
          // Seamless fallback to browser getUserMedia if the native Rust CoreAudio engine fails
          startWebAudioFallback();
        }
      };

      void bootNative();

      return () => {
        cancelled = true;
        unsubEvents?.();
        if (startedByUs) {
          void stopNativeAudioEngine();
        }
        releaseWebFallback?.();
      };
    }

    startWebAudioFallback();

    return () => {
      cancelled = true;
      releaseWebFallback?.();
    };
  }, [enabled]);

  return enabled ? state : IDLE_STATE;
}
