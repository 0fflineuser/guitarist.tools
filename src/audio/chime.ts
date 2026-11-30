import { getSharedAudioContext } from './audioContext';

/** Plays a gentle two-tone harmonic bell chime when an exercise countdown finishes. */
export function playTimerCompleteChime(): void {
  try {
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const notes = [587.33, 880]; // D5 -> A5 warm open fifth
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.14;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.65);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.68);
    });
  } catch {
    // Audio playback is best-effort if autoplay policy blocks it.
  }
}
