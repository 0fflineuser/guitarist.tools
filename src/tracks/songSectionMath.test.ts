import { describe, expect, it } from 'vitest';
import type { TabBar } from '../domain/tabModel';
import type { EffectiveBeat } from './beatMapMath';
import type { SyncedBarTiming } from './tabSyncMath';
import {
  estimateBarTimingsFromBeatMap,
  estimateSongSectionFallback,
  extractSongChaptersFromTab,
  extractTabSectionSpans,
  findActiveChapterIdAtTime,
  inferSectionFromTitle,
  resolveSectionFromSyncedTab,
  resolveSelectedChapterRanges,
  tabHasMatchingSection,
  toggleChapterSelection,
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

  it('should extract chronological song chapters from synced tab timings', () => {
    const chapters = extractSongChaptersFromTab(bars, timings, 32, 'synced-tab');
    expect(chapters).toHaveLength(4);
    expect(chapters.map((c) => c.label)).toEqual(['Intro', 'Verse 1', 'Guitar Solo', 'Outro']);
    expect(chapters[0]).toMatchObject({
      startTime: 0,
      endTime: 8,
      startBarNumber: 1,
      endBarNumber: 2,
      source: 'synced-tab',
    });
    expect(chapters[2]).toMatchObject({
      startTime: 16,
      endTime: 28,
      startBarNumber: 5,
      endBarNumber: 7,
    });
    expect(findActiveChapterIdAtTime(chapters, 18.5)).toBe(chapters[2]!.id);
    expect(findActiveChapterIdAtTime(chapters, 35)).toBeNull();
  });

  it('should estimate bar timings from beat map with automatic 0.5x double-time scaling', () => {
    // 8 tab bars (32 beats), while beat map ran double-time (64 beats at 0.5s each = 32s total)
    const effectiveBeats: EffectiveBeat[] = Array.from({ length: 65 }, (_, k) => ({
      time: k * 0.5,
      beatInBar: (k % 8) + 1,
      barIndex: Math.floor(k / 8),
      isDownbeat: k % 8 === 0,
      localBpm: 120,
      beatsPerBar: 4,
    }));
    const estimated = estimateBarTimingsFromBeatMap(bars, effectiveBeats, 32);
    expect(estimated).toHaveLength(8);
    expect(estimated[0]?.start_sec).toBeCloseTo(0, 2);
    expect(estimated[0]?.end_sec).toBeCloseTo(4, 2);
    expect(estimated[4]?.start_sec).toBeCloseTo(16, 2);
    expect(estimated[7]?.end_sec).toBeCloseTo(32, 2);
  });

  it('should handle single click, Cmd+Click multi-select, Shift+Click range, and merged/disjoint segments', () => {
    const chapters = extractSongChaptersFromTab(bars, timings, 32, 'synced-tab');
    const [intro, verse, solo, outro] = chapters;

    // 1. Plain click selects Intro
    const s1 = toggleChapterSelection(chapters, [], intro!.id);
    expect(s1.selectedIds).toEqual([intro!.id]);

    // 2. Cmd+Click adds Guitar Solo (non-adjacent -> 2 disjoint segments!)
    const s2 = toggleChapterSelection(chapters, s1.selectedIds, solo!.id, { multi: true }, s1.anchorId);
    expect(s2.selectedIds).toEqual([intro!.id, solo!.id]);
    const disjoint = resolveSelectedChapterRanges(chapters, s2.selectedIds, 32);
    expect(disjoint.isDisjoint).toBe(true);
    expect(disjoint.boundingRange).toEqual({ startTime: 0, endTime: 28 });
    expect(disjoint.segments).toEqual([
      { startTime: 0, endTime: 8 },
      { startTime: 16, endTime: 28 },
    ]);
    expect(disjoint.summaryLabel).toBe('Intro + Guitar Solo');

    // 3. Cmd+Click adds Verse 1 (now Intro + Verse 1 + Guitar Solo are contiguous -> 1 merged segment!)
    const s3 = toggleChapterSelection(chapters, s2.selectedIds, verse!.id, { multi: true }, s2.anchorId);
    expect(s3.selectedIds).toEqual([intro!.id, verse!.id, solo!.id]);
    const merged = resolveSelectedChapterRanges(chapters, s3.selectedIds, 32);
    expect(merged.isDisjoint).toBe(false);
    expect(merged.segments).toEqual([{ startTime: 0, endTime: 28 }]);

    // 4. Shift+Click from Intro to Outro selects all 4 chapters
    const s4 = toggleChapterSelection(chapters, [intro!.id], outro!.id, { range: true }, intro!.id);
    expect(s4.selectedIds).toEqual([intro!.id, verse!.id, solo!.id, outro!.id]);

    // 5. Clicking sole selected chapter again deselects it
    const s5 = toggleChapterSelection(chapters, [solo!.id], solo!.id);
    expect(s5.selectedIds).toEqual([]);
  });
});
