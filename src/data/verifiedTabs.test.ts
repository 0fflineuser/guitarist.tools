import { describe, expect, it } from 'vitest';
import {
  buildVerifiedBreakingTheLawBars,
  buildVerifiedForWhomTheBellTollsBars,
  buildVerifiedHolyDiverBars,
  buildVerifiedRunToTheHillsBars,
  buildVerifiedSeekAndDestroyBars,
  buildVerifiedTheTrooperBars,
  getVerifiedTabUpgradeForTitle,
} from './verifiedTabs';
import type { TabBar } from '../domain/tabModel';

function expectContiguousBars(bars: TabBar[], startBar: number, endBar: number) {
  expect(bars).toHaveLength(endBar - startBar + 1);
  expect(bars[0]!.barNumber).toBe(startBar);
  expect(bars[bars.length - 1]!.barNumber).toBe(endBar);
  for (let i = 0; i < bars.length; i++) {
    expect(bars[i]!.barNumber).toBe(startBar + i);
  }
}

describe('verifiedTabs (PDF-exact library across all 6 songs)', () => {
  it('matches Seek And Destroy (259 contiguous bars, Intro 1/2, rests 114-116, G5 pickup, Outro)', () => {
    const bars = buildVerifiedSeekAndDestroyBars();
    expectContiguousBars(bars, 1, 259);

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
    expect(bar2.columns[4]!.isPalmMuted).toBe(false); // D-5 NOT palm muted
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

    // Mid-song rest bars 114-116 exist and preserve PDF bar numbering
    for (const barNum of [114, 115, 116]) {
      const restBar = bars.find((b) => b.barNumber === barNum)!;
      expect(restBar.columns.every((c) => c.notes.length === 0)).toBe(true);
    }

    // Tempo jump to 208 BPM at Pre-Solo and back to 140 BPM at Interlude 1
    expect(bars.some((b) => b.section === 'Pre-Solo' && b.bpm === 208)).toBe(true);
    expect(bars.some((b) => b.section === 'Interlude 1' && b.bpm === 140)).toBe(true);

    // Bar 223 G5 pickup into Outro & Bar 239 E-12 slide down & Bar 255 5/4
    const bar223 = bars.find((b) => b.barNumber === 223)!;
    expect(bar223.columns[7]!.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stringIndex: 4, fret: 10 }),
        expect.objectContaining({ stringIndex: 3, fret: 12 }),
      ]),
    );
    const bar239 = bars.find((b) => b.barNumber === 239)!;
    expect(bar239.columns[7]!.notes[0]).toMatchObject({ stringIndex: 5, fret: 12, technique: 's' });
    expect(bars.find((b) => b.barNumber === 255)?.beats).toBe(5);
  });

  it('matches Run To The Hills (Bars 5-154, unison bends, 5/4, 180 BPM gallop, 16-bar Solo, Interlude, full Final Chorus & Outro)', () => {
    const bars = buildVerifiedRunToTheHillsBars();
    expectContiguousBars(bars, 5, 154);

    expect(bars[0]!.bpm).toBe(120);
    // Bar 5 beat 1: e-12 stationary + B-15 bent
    expect(bars[0]!.columns[0]!.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stringIndex: 0, fret: 12 }),
        expect.objectContaining({ stringIndex: 1, fret: 15, technique: 'b' }),
      ]),
    );
    // Bar 24 is 5/4, Bar 25 jumps to 180 BPM
    expect(bars.find((b) => b.barNumber === 24)?.beats).toBe(5);
    expect(bars.find((b) => b.barNumber === 25)?.bpm).toBe(180);

    // Solo starts at Bar 85 (16 bars: 85..100), Interlude at Bar 101, Final Chorus at Bar 117, Outro at Bar 145
    expect(bars.find((b) => b.barNumber === 85)?.section).toBe('Solo');
    expect(bars.find((b) => b.barNumber === 101)?.section).toBe('Interlude');
    expect(bars.find((b) => b.barNumber === 117)?.section).toBe('Chorus');
    expect(bars.find((b) => b.barNumber === 145)?.section).toBe('Outro');

    // Interlude uses A-string open 0 (stringIndex 4) palm-muted alternating with unmuted D/G chords
    const interlude = bars.find((b) => b.barNumber === 101)!;
    expect(interlude.columns[0]!.isPalmMuted).toBe(false);
    expect(interlude.columns[1]!.isPalmMuted).toBe(true);
    expect(interlude.columns[1]!.notes[0]).toMatchObject({ stringIndex: 4, fret: 0 });
  });

  it('matches Breaking The Law (106 contiguous bars, 164/165/164 BPM, Intro, Verse, Pre-Chorus, Chorus, Bridge, Outro)', () => {
    const bars = buildVerifiedBreakingTheLawBars();
    expectContiguousBars(bars, 1, 106);

    expect(bars[0]!.section).toBe('Intro');
    expect(bars[0]!.bpm).toBe(164);
    expect(bars.some((b) => b.section === 'Chorus' && b.bpm === 165)).toBe(true);
    expect(bars.some((b) => b.section === 'Verse 2' && b.bpm === 164)).toBe(true);
    expect(bars.find((b) => b.barNumber === 58)?.section).toBe('Bridge');
    expect(bars.some((b) => b.section === 'Outro' && b.bpm === 164)).toBe(true);
  });

  it('matches For Whom The Bell Tolls (145 contiguous bars, 117 BPM, 3-bar Intro rest, Solo, alternating 4/4 & 6/4 Outro)', () => {
    const bars = buildVerifiedForWhomTheBellTollsBars();
    expectContiguousBars(bars, 1, 145);

    expect(bars[0]!.section).toBe('Intro');
    expect(bars[0]!.bpm).toBe(117);
    expect(bars.slice(0, 3).every((b) => b.columns.every((c) => c.notes.length === 0))).toBe(true);
    expect(bars.some((b) => b.section === 'Solo')).toBe(true);
    expect(bars.some((b) => b.section === 'Chorus')).toBe(true);
    expect(bars.some((b) => b.section === 'Outro')).toBe(true);
    // Outro contains 6/4 bars per PDF p.4
    const outroStart = bars.findIndex((b) => b.section === 'Outro');
    expect(bars.slice(outroStart).some((b) => b.beats === 6)).toBe(true);
  });

  it('matches Holy Diver (90 contiguous bars, 92 BPM, 6/4 Bar 8, Bridge, Solo, Outro)', () => {
    const bars = buildVerifiedHolyDiverBars();
    expectContiguousBars(bars, 1, 90);

    expect(bars[0]!.section).toBe('Intro');
    expect(bars[0]!.bpm).toBe(92);
    expect(bars.find((b) => b.barNumber === 8)?.beats).toBe(6);
    expect(bars.some((b) => b.section === 'Bridge')).toBe(true);
    expect(bars.some((b) => b.section === 'Solo')).toBe(true);
    expect(bars.some((b) => b.section === 'Outro')).toBe(true);
  });

  it('matches The Trooper (169 contiguous bars, 163 BPM, Intro, Riff, Solo, Solo 2, Outro)', () => {
    const bars = buildVerifiedTheTrooperBars();
    expectContiguousBars(bars, 1, 169);

    expect(bars[0]!.section).toBe('Intro');
    expect(bars[0]!.bpm).toBe(163);
    expect(bars.some((b) => b.section === 'Riff')).toBe(true);
    expect(bars.some((b) => b.section === 'Solo')).toBe(true);
    expect(bars.some((b) => b.section === 'Solo 2')).toBe(true);
    expect(bars.some((b) => b.section === 'Outro')).toBe(true);
  });

  it('resolves verified tab upgrades for all 6 song titles', () => {
    expect(getVerifiedTabUpgradeForTitle('Seek And Destroy')?.bpm).toBe(140);
    expect(getVerifiedTabUpgradeForTitle('Run To The Hills')?.bpm).toBe(120);
    expect(getVerifiedTabUpgradeForTitle('Breaking The Law')?.bpm).toBe(164);
    expect(getVerifiedTabUpgradeForTitle('For Whom The Bell Tolls')?.bpm).toBe(117);
    expect(getVerifiedTabUpgradeForTitle('Holy Diver')?.bpm).toBe(92);
    expect(getVerifiedTabUpgradeForTitle('The Trooper')?.bpm).toBe(163);
  });
});
