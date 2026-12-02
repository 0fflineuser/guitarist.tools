import { describe, expect, it } from 'vitest';
import type { TabBar } from '../domain/tabModel';
import type { SyncedBarTiming } from './tabSyncMath';
import {
  estimateSongSectionFallback,
  extractTabSectionSpans,
  inferSectionFromTitle,
  resolveSectionFromSyncedTab,
  tabHasMatchingSection,
} from './songSectionMath';

function makeBar(index: number, section?: string): TabBar {
  return {
    index,
    barNumber: index + 1,
    beats: 4,
    stepsPerBar: 8,
    columns: [],
    section,
  };
}

describe('songSectionMath', () => {
  const bars: TabBar[] = [
    makeBar(0, 'Intro'),
    makeBar(1),
    makeBar(2, 'Verse 1'),
    makeBar(3),
    makeBar(4, 'Guitar Solo'),
    makeBar(5),
    makeBar(6),
    makeBar(7, 'Outro'),
  ];

  const timings: SyncedBarTiming[] = bars.map((_, i) => ({
    bar_index: i,
    start_sec: i * 4,
    end_sec: (i + 1) * 4,
  }));

  it('should extract contiguous section spans across bars', () => {
    const spans = extractTabSectionSpans(bars);
    expect(spans).toEqual([
      { label: 'Intro', startBarIdx: 0, endBarIdx: 1 },
      { label: 'Verse 1', startBarIdx: 2, endBarIdx: 3 },
      { label: 'Guitar Solo', startBarIdx: 4, endBarIdx: 6 },
      { label: 'Outro', startBarIdx: 7, endBarIdx: 7 },
    ]);
  });

  it('should resolve "solo" from synced tab bars into exact start/end timestamps', () => {
    expect(tabHasMatchingSection(bars, 'solo')).toBe(true);
    expect(tabHasMatchingSection(bars, 'chorus')).toBe(false);

    const resolved = resolveSectionFromSyncedTab('solo', bars, timings, 40);
    expect(resolved).not.toBeNull();
    expect(resolved?.source).toBe('tab');
    expect(resolved?.label).toBe('Guitar Solo');
    expect(resolved?.range).toEqual({ startTime: 16, endTime: 28 });
  });

  it('should locate the solo via lead guitar stem energy when no synced tab exists', () => {
    const peaks = new Float32Array(200).fill(0.1);
    // Inject loud lead guitar solo burst around 60%–70% of a 200s song (120s–140s)
    for (let i = 120; i < 144; i += 1) {
      peaks[i] = 0.95;
    }

    const resolved = estimateSongSectionFallback('Solo', 200, [], peaks);
    expect(resolved?.source).toBe('stem-energy');
    expect(resolved?.range.startTime).toBeGreaterThanOrEqual(115);
    expect(resolved?.range.startTime).toBeLessThanOrEqual(125);
  });

  it('should infer standard and compound section labels from spoken exercise titles', () => {
    expect(inferSectionFromTitle('Play the solo of The Trooper')).toBe('Solo');
    expect(inferSectionFromTitle('Create an exercise with the pre-solo of Seek and Destroy')).toBe('Pre-Solo');
    expect(inferSectionFromTitle('Seek and Destroy pre solo')).toBe('Pre-Solo');
    expect(inferSectionFromTitle('Holy Diver Intro')).toBe('Intro');
    expect(inferSectionFromTitle('The Trooper')).toBeUndefined();
  });

  it('should distinguish Pre-Solo from Solo in synced tab matching and stem-energy fallback', () => {
    const preSoloBars: TabBar[] = [
      makeBar(0, 'Intro'),
      makeBar(1, 'Verse'),
      makeBar(2, 'Pre-Solo'),
      makeBar(3),
      makeBar(4, 'Solo'),
      makeBar(5),
    ];
    const preSoloTimings: SyncedBarTiming[] = preSoloBars.map((_, i) => ({
      bar_index: i,
      start_sec: i * 4,
      end_sec: (i + 1) * 4,
    }));

    const preSolo = resolveSectionFromSyncedTab('Pre-Solo', preSoloBars, preSoloTimings, 24);
    expect(preSolo?.label).toBe('Pre-Solo');
    expect(preSolo?.range).toEqual({ startTime: 8, endTime: 16 });

    const mainSolo = resolveSectionFromSyncedTab('Solo', preSoloBars, preSoloTimings, 24);
    expect(mainSolo?.label).toBe('Solo');
    expect(mainSolo?.range).toEqual({ startTime: 16, endTime: 24 });

    // A tab with ONLY "Guitar Solo" must not falsely match "Pre-Solo"
    expect(tabHasMatchingSection(bars, 'Pre-Solo')).toBe(false);

    // Stem-energy fallback for "Pre-Solo" should target the window right BEFORE the solo burst
    const peaks = new Float32Array(200).fill(0.1);
    for (let i = 120; i < 144; i += 1) peaks[i] = 0.95;
    const fallbackPreSolo = estimateSongSectionFallback('Pre-Solo', 200, [], peaks);
    expect(fallbackPreSolo?.source).toBe('stem-energy');
    expect(fallbackPreSolo?.range.endTime).toBeLessThanOrEqual(125);
    expect(fallbackPreSolo?.range.startTime).toBeLessThan(110);
  });
});
