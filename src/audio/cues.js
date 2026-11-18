import { getSharedAudioContext } from '../utils/audioContext';

/** Plays a short sequence of sine tones: `[{ freq, at, duration, gain }]`. */
function playTones(tones) {
  const ctx = getSharedAudioContext();
  if (ctx.state === 'suspended') ctx.resume();
  const now = ctx.currentTime;
  tones.forEach(({ freq, at = 0, duration = 0.2, gain = 0.08 }) => {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const start = now + at;
    osc.type = 'sine';
    osc.frequency.value = freq;
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(gain, start + 0.02);
    env.gain.exponentialRampToValueAtTime(0.001, start + duration);
    osc.connect(env);
    env.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  });
}

/** Rising C major arpeggio for a completed challenge. */
export const playSuccessChime = () =>
  playTones([523.25, 659.25, 783.99, 1046.5].map((freq, i) => ({ freq, at: i * 0.12, duration: 0.6, gain: 0.15 })));

/** Short blip for a completed step. */
export const playStepCue = () => playTones([{ freq: 659.25, duration: 0.12, gain: 0.06 }]);

/** Two-note cue for a completed drill. */
export const playCompleteCue = () =>
  playTones([
    { freq: 587.33, duration: 0.25 },
    { freq: 880, at: 0.08, duration: 0.25 },
  ]);
