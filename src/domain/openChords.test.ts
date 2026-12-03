import { describe, expect, it } from 'vitest';
import {
  OPEN_CHORD_PROGRESSIONS,
  OPEN_CHORDS,
  advanceOpenChordCycle,
  evaluateOpenChordAudioFrame,
  evaluatePlayedMidiAgainstOpenChord,
  findOpenPositionForMidi,
  getChordStringTargets,
  type OpenChordId,
} from './openChords';

function synthesizeChordSignal(chordId: OpenChordId, sampleRate = 48000, length = 4096): Float32Array {
  const targets = getChordStringTargets(chordId);
  const out = new Float32Array(length);
  const amp = 0.65 / Math.max(1, targets.length);

  for (const t of targets) {
    const f0 = 440 * Math.pow(2, (t.midiNote - 69) / 12);
    for (let i = 0; i < length; i += 1) {
      const sec = i / sampleRate;
      // Guitar-like rich harmonic spectrum (fundamental + harmonics 2..4)
      const val =
        Math.sin(2 * Math.PI * f0 * sec) * 1.0 +
        Math.sin(2 * Math.PI * f0 * 2 * sec) * 0.55 +
        Math.sin(2 * Math.PI * f0 * 3 * sec) * 0.3 +
        Math.sin(2 * Math.PI * f0 * 4 * sec) * 0.15;
      out[i] = (out[i] ?? 0) + val * amp;
    }
  }
  return out;
}

describe('openChords domain', () => {
  it('orders popular open chord progressions from rank 1 upward with valid chord voicings', () => {
    expect(OPEN_CHORD_PROGRESSIONS.length).toBeGreaterThanOrEqual(15);
    expect(OPEN_CHORD_PROGRESSIONS[0]!.chords).toEqual(['G', 'D', 'Em', 'C']);

    OPEN_CHORD_PROGRESSIONS.forEach((prog, idx) => {
      expect(prog.rank).toBe(idx + 1);
      expect(prog.chords.length).toBeGreaterThanOrEqual(3);
      for (const chordId of prog.chords) {
        expect(OPEN_CHORDS[chordId]).toBeDefined();
        expect(getChordStringTargets(chordId).length).toBeGreaterThanOrEqual(4);
      }
    });
  });

  it('matches synthesized open chords as correct (green) and rejects wrong chords as wrong (red)', () => {
    const gAudio = synthesizeChordSignal('G');
    const cAudio = synthesizeChordSignal('C');
    const emAudio = synthesizeChordSignal('Em');
    const dAudio = synthesizeChordSignal('D');

    const gOnG = evaluateOpenChordAudioFrame(gAudio, 48000, 'G');
    expect(gOnG.status).toBe('correct');
    expect(gOnG.matchedStrings.length).toBeGreaterThanOrEqual(4);

    const cOnG = evaluateOpenChordAudioFrame(cAudio, 48000, 'G');
    expect(cOnG.status).toBe('wrong');

    const emOnEm = evaluateOpenChordAudioFrame(emAudio, 48000, 'Em');
    expect(emOnEm.status).toBe('correct');

    const dOnEm = evaluateOpenChordAudioFrame(dAudio, 48000, 'Em');
    expect(dOnEm.status).toBe('wrong');

    // Relative major/minor separation: Em played against G must be rejected as wrong
    const emOnG = evaluateOpenChordAudioFrame(emAudio, 48000, 'G');
    expect(emOnG.status).toBe('wrong');

    const cOnC = evaluateOpenChordAudioFrame(cAudio, 48000, 'C');
    expect(cOnC.status).toBe('correct');
    const amAudio = synthesizeChordSignal('Am');
    expect(evaluateOpenChordAudioFrame(amAudio, 48000, 'C').status).toBe('wrong');
    expect(evaluateOpenChordAudioFrame(amAudio, 48000, 'Am').status).toBe('correct');
  });

  it('evaluates single MIDI notes against open chords and maps open positions (frets 0..4)', () => {
    // Low G (MIDI 43 = low E fret 3) belongs to G major
    const good = evaluatePlayedMidiAgainstOpenChord(43, 'G');
    expect(good.isChordTone).toBe(true);
    expect(good.matchingStrings).toContain(5);
    expect(good.openPosition).toEqual({ stringIndex: 5, fret: 3 });

    // C (MIDI 48 = A string fret 3) is NOT in G major
    const wrong = evaluatePlayedMidiAgainstOpenChord(48, 'G');
    expect(wrong.isChordTone).toBe(false);
    expect(wrong.matchingStrings).toHaveLength(0);
    expect(findOpenPositionForMidi(48)).toEqual({ stringIndex: 4, fret: 3 });
  });

  it('cycles circularly through chords and flags loop completion on wrap-around', () => {
    expect(advanceOpenChordCycle(0, 4)).toEqual({ nextIndex: 1, completedCycle: false });
    expect(advanceOpenChordCycle(2, 4)).toEqual({ nextIndex: 3, completedCycle: false });
    expect(advanceOpenChordCycle(3, 4)).toEqual({ nextIndex: 0, completedCycle: true });
  });
});
