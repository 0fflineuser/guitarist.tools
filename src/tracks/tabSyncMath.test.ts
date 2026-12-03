import { describe, expect, it } from 'vitest';
import {
  collectSongSectionOptions,
  findBestMatchingTabCandidate,
  resolveSyncedTabCursor,
  resolveSyncedTabPositionToSeconds,
  type SyncedBarTiming,
  type SyncedTabCandidate,
} from './tabSyncMath';
import type { TabBar } from '../domain/tabModel';

function makeDummyBars(count: number, stepsPerBar = 8): TabBar[] {
  return Array.from({ length: count }, (_, index) => ({
    index,
    stepsPerBar,
    beats: 4,
    columns: Array.from({ length: stepsPerBar }, (__, stepInBar) => ({
      id: `${index}-${stepInBar}`,
      barIndex: index,
      stepInBar,
      notes: [],
    })),
  }));
}

describe('tabSyncMath', () => {
  const candidates: SyncedTabCandidate[] = [
    {
      key: 'tabs:rtth:rhythm',
      songId: 'rtth',
      trackId: 'rhythm',
      title: 'Run to the Hills',
      artist: 'Iron Maiden',
      trackName: 'Rhythm Guitar',
      role: 'rhythm',
      bpm: 176,
      bars: makeDummyBars(4),
      source: 'tabs',
    },
    {
      key: 'tabs:seek:rhythm',
      songId: 'seek',
      trackId: 'rhythm',
      title: 'Seek and Destroy',
      artist: 'Metallica',
      trackName: 'Rhythm Guitar',
      role: 'rhythm',
      bpm: 140,
      bars: makeDummyBars(4),
      source: 'tabs',
    },
  ];

  it('matches noisy uploaded track filenames to existing tabs in the library', () => {
    const seek = findBestMatchingTabCandidate(
      'Seek & Destroy (Remastered) [FLTchCiC0T0].mp4',
      'Metallica',
      candidates,
    );
    expect(seek?.candidate.songId).toBe('seek');

    const rtth = findBestMatchingTabCandidate(
      'Iron Maiden - Run To The Hills - Remastered [Q3sJlr0kw8I].mp4',
      '',
      candidates,
    );
    expect(rtth?.candidate.songId).toBe('rtth');

    const unrelated = findBestMatchingTabCandidate('Holy Diver [v9M7g-nKMBU].mp4', 'Dio', candidates);
    expect(unrelated).toBeNull();
  });

  it('resolves live cursor bar and step smoothly with intro silence and user offset', () => {
    const bars = makeDummyBars(3, 8);
    const timings: SyncedBarTiming[] = [
      { bar_index: 0, start_sec: 8.0, end_sec: 10.0 },
      { bar_index: 1, start_sec: 10.0, end_sec: 12.0 },
      { bar_index: 2, start_sec: 12.0, end_sec: 13.6 },
    ];

    expect(resolveSyncedTabCursor(3.0, timings, bars)).toBeNull();
    expect(resolveSyncedTabCursor(8.0, timings, bars)).toEqual({ bar: 0, step: 0 });
    expect(resolveSyncedTabCursor(9.05, timings, bars)).toEqual({ bar: 0, step: 4 });
    expect(resolveSyncedTabCursor(12.85, timings, bars)).toEqual({ bar: 2, step: 4 });
    // User +0.25s offset nudges cursor 1 step forward on a 2.0s/8-step bar
    expect(resolveSyncedTabCursor(9.0, timings, bars, 0.25)).toEqual({ bar: 0, step: 5 });
    expect(resolveSyncedTabCursor(14.5, timings, bars)).toBeNull();
  });

  it('converts clicked tab bar/step positions back into audio seek timestamps', () => {
    const bars = makeDummyBars(2, 8);
    const timings: SyncedBarTiming[] = [
      { bar_index: 0, start_sec: 4.0, end_sec: 6.0 },
      { bar_index: 1, start_sec: 6.0, end_sec: 8.0 },
    ];
    expect(resolveSyncedTabPositionToSeconds({ bar: 1, step: 4 }, timings, bars, 0)).toBeCloseTo(
      7.0,
      3,
    );
  });

  it('snaps cursor to active sparse columns and round-trips clicked positions without float drift', () => {
    const sparseBars: TabBar[] = [
      {
        index: 0,
        stepsPerBar: 16,
        beats: 4,
        columns: [0, 4, 8, 12].map((stepInBar) => ({
          id: `0-${stepInBar}`,
          barIndex: 0,
          stepInBar,
          notes: [],
        })),
      },
      {
        index: 1,
        stepsPerBar: 8,
        beats: 4,
        columns: [], // Whole-bar rest
      },
    ];
    const timings: SyncedBarTiming[] = [
      { bar_index: 0, start_sec: 12.3456, end_sec: 14.1234 },
      { bar_index: 1, start_sec: 14.1234, end_sec: 15.9012 },
    ];

    for (const step of [0, 4, 8, 12]) {
      const seekSec = resolveSyncedTabPositionToSeconds({ bar: 0, step }, timings, sparseBars, 0);
      expect(seekSec).not.toBeNull();
      expect(resolveSyncedTabCursor(seekSec!, timings, sparseBars, 0)).toEqual({ bar: 0, step });
    }

    // Mid-beat time between step 4 and step 8 snaps cleanly to column 4 (never a missing step)
    const midBeat = 12.3456 + (6 / 16) * (14.1234 - 12.3456);
    expect(resolveSyncedTabCursor(midBeat, timings, sparseBars, 0)).toEqual({ bar: 0, step: 4 });

    // Empty whole-bar rest resolves to step 0 and seeks to bar start
    const restSec = resolveSyncedTabPositionToSeconds({ bar: 1, step: 0 }, timings, sparseBars, 0);
    expect(restSec).toBeCloseTo(14.1234, 4);
    expect(resolveSyncedTabCursor(restSec!, timings, sparseBars, 0)).toEqual({ bar: 1, step: 0 });
  });

  it('loads distinct song section options with bar ranges from matching tabs', () => {
    const seekBars = makeDummyBars(6, 8).map((bar, idx) => ({
      ...bar,
      barNumber: idx + 1,
      section: idx === 0 ? 'Intro' : idx === 2 ? 'Pre-Solo' : idx === 4 ? 'Solo' : undefined,
    }));
    const seekCandidates: SyncedTabCandidate[] = [
      ...candidates,
      {
        key: 'tabs:seek:lead',
        songId: 'seek',
        trackId: 'lead',
        title: 'Seek & Destroy',
        artist: 'Metallica',
        trackName: 'Lead Guitar',
        role: 'lead',
        bpm: 140,
        bars: seekBars,
        source: 'tabs',
      },
    ];

    const sections = collectSongSectionOptions('Seek and Destroy', 'Metallica', seekCandidates);
    expect(sections.map((s) => s.value)).toEqual(['Intro', 'Pre-Solo', 'Solo']);
    expect(sections.map((s) => s.label)).toEqual([
      'Intro (Bars 1–2)',
      'Pre-Solo (Bars 3–4)',
      'Solo (Bars 5–6)',
    ]);
    expect(collectSongSectionOptions('Unmatched Song', '', seekCandidates)).toEqual([]);
  });
});
