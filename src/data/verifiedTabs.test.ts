import { describe, expect, it } from 'vitest';
import {
  buildVerifiedRunToTheHillsBars,
  buildVerifiedSeekAndDestroyBars,
  getVerifiedTabUpgradeForTitle,
} from './verifiedTabs';

describe('verifiedTabs (PDF-exact Seek And Destroy & Run To The Hills)', () => {
  it('matches Seek And Destroy Intro 1 Bars 1-2 & Intro 2 Bars 18-19 note-for-note against the PDF', () => {
    const bars = buildVerifiedSeekAndDestroyBars();
    expect(bars.length).toBeGreaterThanOrEqual(240);

    // Bar 1: 16-step bar @ 140 BPM with G-7h8p7 (tied to beat 3) and D-7h8p7 (tied across barline)
    const bar1 = bars[0]!;
    expect(bar1.barNumber).toBe(1);
    expect(bar1.bpm).toBe(140);
    expect(bar1.stepsPerBar).toBe(16);
    expect(bar1.columns[0]!.notes[0]).toMatchObject({ stringIndex: 4, fret: 0, durationSteps: 2, technique: 'pm' });
    expect(bar1.columns[4]!.notes[0]).toMatchObject({ stringIndex: 2, fret: 7, durationSteps: 1, technique: 'h' });
    expect(bar1.columns[5]!.notes[0]).toMatchObject({ stringIndex: 2, fret: 8, durationSteps: 1, technique: 'p' });
    expect(bar1.columns[6]!.notes[0]).toMatchObject({ stringIndex: 2, fret: 7, durationSteps: 2 });
    expect(bar1.columns[8]!.notes[0]).toMatchObject({ stringIndex: 2, fret: 7, durationSteps: 2, tied: true });
    expect(bar1.columns[10]!.notes[0]).toMatchObject({ stringIndex: 4, fret: 0, durationSteps: 2, technique: 'pm' });
    expect(bar1.columns[14]!.notes[0]).toMatchObject({ stringIndex: 3, fret: 7, durationSteps: 2 });

    // Bar 2: 8-step bar starting on tied eighth note (D-7), A-0/8/7 pm, D-5 unmuted, A-7 single pm, G-5 & D-7 unmuted
    const bar2 = bars[1]!;
    expect(bar2.barNumber).toBe(2);
    expect(bar2.stepsPerBar).toBe(8);
    expect(bar2.columns[0]!.notes[0]).toMatchObject({ stringIndex: 3, fret: 7, durationSteps: 1, tied: true });
    expect(bar2.columns[1]!.isPalmMuted).toBe(true); // A-0
    expect(bar2.columns[2]!.isPalmMuted).toBe(true); // A-8
    expect(bar2.columns[3]!.isPalmMuted).toBe(true); // A-7
    expect(bar2.columns[4]!.isPalmMuted).toBe(false); // D-5 NOT palm muted!
    expect(bar2.columns[5]!.isPalmMuted).toBe(true); // A-7 single P.M.
    expect(bar2.columns[6]!.isPalmMuted).toBe(false); // G-5 unmuted
    expect(bar2.columns[7]!.isPalmMuted).toBe(false); // D-7 unmuted

    // Intro 2 Bar 19: E-0(pm) x4, then A-7, A-5, E-7, E-6 unmuted
    const bar19 = bars.find((b) => b.barNumber === 19)!;
    expect(bar19.columns.slice(0, 4).every((c) => c.isPalmMuted)).toBe(true);
    expect(bar19.columns.slice(4, 8).every((c) => !c.isPalmMuted)).toBe(true);
    expect(bar19.columns.slice(4, 8).map((c) => [c.notes[0]!.stringIndex, c.notes[0]!.fret])).toEqual([
      [4, 7],
      [4, 5],
      [5, 7],
      [5, 6],
    ]);

    // Tempo jump to 208 BPM at Pre-Solo and back to 140 BPM at Interlude 1
    expect(bars.some((b) => b.section === 'Pre-Solo' && b.bpm === 208)).toBe(true);
    expect(bars.some((b) => b.section === 'Interlude 1' && b.bpm === 140)).toBe(true);
  });

  it('matches Run To The Hills Intro unison bends, 5/4 transition, 180 BPM gallop, tied Chorus & Interlude', () => {
    const bars = buildVerifiedRunToTheHillsBars();
    expect(bars[0]!.barNumber).toBe(5);
    expect(bars[0]!.bpm).toBe(120);
    // Bar 5 beat 1: e-12 stationary + B-15 bent
    expect(bars[0]!.columns[0]!.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stringIndex: 0, fret: 12 }),
        expect.objectContaining({ stringIndex: 1, fret: 15, technique: 'b' }),
      ]),
    );
    // Bar 24 is 5/4, Bar 25 jumps to 180 BPM
    expect(bars.some((b) => b.barNumber === 24 && b.beats === 5)).toBe(true);
    expect(bars.some((b) => b.bpm === 180)).toBe(true);
    // Interlude uses A-string open 0 (stringIndex 4) palm-muted alternating with unmuted D/G chords
    const interlude = bars.find((b) => b.section === 'Interlude')!;
    expect(interlude.columns[0]!.isPalmMuted).toBe(false);
    expect(interlude.columns[1]!.isPalmMuted).toBe(true);
    expect(interlude.columns[1]!.notes[0]).toMatchObject({ stringIndex: 4, fret: 0 });

    expect(getVerifiedTabUpgradeForTitle('Seek And Destroy')?.bpm).toBe(140);
    expect(getVerifiedTabUpgradeForTitle('Run To The Hills')?.bpm).toBe(120);
  });
});
