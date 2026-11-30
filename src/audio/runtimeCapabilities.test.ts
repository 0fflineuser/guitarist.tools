import { describe, expect, it } from 'vitest';
import { getRuntimeCapabilities } from './runtimeCapabilities';

describe('runtimeCapabilities (Desktop Tauri+Rust vs Web fallback)', () => {
  it('enables CoreAudio and PDF tab upload in Desktop Tauri mode', () => {
    const caps = getRuntimeCapabilities(true);
    expect(caps.isDesktopApp).toBe(true);
    expect(caps.audioBackend).toBe('coreaudio');
    expect(caps.isTabUploadAvailable).toBe(true);
    expect(caps.inputShortLabel).toBe('AM4');
    expect(caps.engineBadgeLabel).toContain('CoreAudio');
  });

  it('falls back to Web Audio getUserMedia and disables PDF tab upload in Web mode', () => {
    const caps = getRuntimeCapabilities(false);
    expect(caps.isDesktopApp).toBe(false);
    expect(caps.audioBackend).toBe('web-audio');
    expect(caps.isTabUploadAvailable).toBe(false);
    expect(caps.inputShortLabel).toBe('Mic');
    expect(caps.engineBadgeLabel).toContain('Web Audio');
  });

  it('defaults to Web mode when __TAURI_INTERNALS__ is absent', () => {
    const caps = getRuntimeCapabilities();
    expect(caps.isDesktopApp).toBe(false);
    expect(caps.isTabUploadAvailable).toBe(false);
    expect(caps.audioBackend).toBe('web-audio');
  });
});
