import { isTauriRuntime } from './nativeRhythmBridge';

export type AudioBackendKind = 'coreaudio' | 'web-audio';

export interface RuntimeCapabilities {
  /** True when running inside the Tauri macOS desktop app with the Rust CoreAudio backend. */
  readonly isDesktopApp: boolean;
  /** Audio capture backend: native Rust CoreAudio on desktop, `getUserMedia` Web Audio in browsers. */
  readonly audioBackend: AudioBackendKind;
  /** PDF/Gemini tab upload is only available in the desktop app; web mode disables tab upload. */
  readonly isTabUploadAvailable: boolean;
  /** Concise short label for audio connection buttons ("AM4" vs "Mic"). */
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
    audioBackend: isDesktopApp ? 'coreaudio' : 'web-audio',
    isTabUploadAvailable: isDesktopApp,
    inputShortLabel: isDesktopApp ? 'AM4' : 'Mic',
    engineBadgeLabel: isDesktopApp ? 'CoreAudio · 48 kHz DI' : 'Web Audio · 48 kHz DI',
  };
}
