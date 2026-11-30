let sharedContext: AudioContext | null = null;

/** Returns the lazily created shared Web Audio context across metronome, chimes, and tuner. */
export function getSharedAudioContext(): AudioContext {
  if (!sharedContext || sharedContext.state === 'closed') {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedContext = new AudioCtx({ latencyHint: 'interactive' });
  }
  return sharedContext;
}
