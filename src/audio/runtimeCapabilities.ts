import { isTauriRuntime } from './nativeRhythmBridge';

export type AudioBackendKind = 'native' | 'web-audio';

export interface RuntimeCapabilities {
  /** True when running inside the Tauri desktop app with the Rust native audio backend. */
  readonly isDesktopApp: boolean;
  /** Audio capture backend: cross-platform Rust native audio on desktop (CoreAudio/WASAPI/ALSA), `getUserMedia` on web. */
  readonly audioBackend: AudioBackendKind;
  /** Zero-Python local tab upload (PDF, Guitar Pro .gp, MusicXML, ASCII) works on both Desktop and Web. */
  readonly isTabUploadAvailable: boolean;
  /** Local AI stem separation & filesystem track storage require the Desktop app. */
  readonly isTrackExtractionAvailable: boolean;
  /** Concise short label for audio connection buttons ("Interface" vs "Mic"). */
  readonly inputShortLabel: string;
  /** Studio footer badge label describing the active audio engine. */
  readonly engineBadgeLabel: string;
}

/**
 * Resolves runtime capabilities for the active host environment (Desktop Tauri+Rust vs Web browser).
 * Purely accepts an optional override for deterministic unit testing.
 */
export function getRuntimeCapabilities(isDesktopOverride?: boolean): RuntimeCapabilities {
  const isDesktopApp = isDesktopOverride ?? isTauriRuntime();
  return {
    isDesktopApp,
    audioBackend: isDesktopApp ? 'native' : 'web-audio',
    isTabUploadAvailable: true,
    isTrackExtractionAvailable: isDesktopApp,
    inputShortLabel: isDesktopApp ? 'Interface' : 'Mic',
    engineBadgeLabel: isDesktopApp ? 'Native Audio · 48 kHz' : 'Web Audio · 48 kHz DI',
  };
}
