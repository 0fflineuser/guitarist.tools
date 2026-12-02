import type { TabBar } from '../domain/tabModel';
import type { EffectiveBeat } from './beatMapMath';
import type { SyncedBarTiming } from './tabSyncMath';
import { normalizeTrackLoopRange, type TrackLoopRange } from './trackLoopMath';

export interface ResolvedSongSection {
  readonly label: string;
  readonly range: TrackLoopRange;
  readonly source: 'tab' | 'stem-energy' | 'structure-estimate';
  readonly startBarIndex?: number;
  readonly endBarIndex?: number;
}

export interface TabSectionSpan {
  readonly label: string;
  readonly startBarIdx: number;
  readonly endBarIdx: number;
}

export interface SongSectionOption {
  /** Canonical section label saved in `widget.sectionQuery` (e.g. `"Pre-Solo"`). */
  readonly value: string;
  /** Display label shown in select boxes (e.g. `"Pre-Solo (Bars 49–56)"`). */
  readonly label: string;
  readonly source: 'tab' | 'estimated';
  readonly startBarNumber?: number;
  readonly endBarNumber?: number;
}

export const STANDARD_SONG_SECTION_OPTIONS: readonly SongSectionOption[] = [
  { value: 'Intro', label: 'Intro', source: 'estimated' },
  { value: 'Main Riff', label: 'Main Riff', source: 'estimated' },
  { value: 'Verse', label: 'Verse', source: 'estimated' },
  { value: 'Pre-Chorus', label: 'Pre-Chorus', source: 'estimated' },
  { value: 'Chorus', label: 'Chorus', source: 'estimated' },
  { value: 'Bridge', label: 'Bridge', source: 'estimated' },
  { value: 'Pre-Solo', label: 'Pre-Solo', source: 'estimated' },
  { value: 'Solo', label: 'Solo', source: 'estimated' },
  { value: 'Outro', label: 'Outro', source: 'estimated' },
];

const SECTION_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  preSolo: ['pre solo', 'presolo', 'before solo', 'solo lead in', 'solo buildup', 'pre guitar solo'],
  preChorus: ['pre chorus', 'prechorus', 'build up'],
  postChorus: ['post chorus', 'postchorus'],
  solo: ['solo', 'guitar solo', 'lead', 'lead solo', 'main solo', 'outro solo', 'guitar break'],
  intro: ['intro', 'introduction', 'opening'],
  verse: ['verse', 'verse 1', 'verse 2', 'verse 3'],
  chorus: ['chorus', 'chorus 1', 'chorus 2', 'hook', 'refrain'],
  bridge: ['bridge', 'interlude', 'breakdown', 'middle 8'],
  outro: ['outro', 'ending', 'coda', 'fade'],
  riff: ['riff', 'main riff', 'intro riff', 'theme'],
};

function normalizeSectionText(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function isPreSoloText(norm: string): boolean {
  return /\bpre\s*solo\b|\bpresolo\b|\bbefore\s+(?:the\s+)?solo\b|\bsolo\s+lead\s+in\b|\bpre\s+guitar\s+solo\b/.test(
    norm,
  );
}

function isPreChorusText(norm: string): boolean {
  return /\bpre\s*chorus\b|\bprechorus\b/.test(norm);
}

/** Extracts contiguous `[startBarIdx, endBarIdx]` spans from tab bars that carry `bar.section` tags. */
export function extractTabSectionSpans(bars: readonly TabBar[]): TabSectionSpan[] {
  const spans: TabSectionSpan[] = [];
  let currentLabel: string | null = null;
  let currentStart = -1;

  for (let i = 0; i < bars.length; i += 1) {
    const raw = bars[i]?.section?.trim();
    if (raw) {
      if (currentLabel !== null && currentStart >= 0) {
        spans.push({ label: currentLabel, startBarIdx: currentStart, endBarIdx: i - 1 });
      }
      currentLabel = raw;
      currentStart = i;
    }
  }

  if (currentLabel !== null && currentStart >= 0 && bars.length > 0) {
    spans.push({ label: currentLabel, startBarIdx: currentStart, endBarIdx: bars.length - 1 });
  }
  return spans;
}

/** Scores how closely a tab section label matches a user query like `"solo"`, `"pre-solo"`, or `"guitar solo"`. */
export function scoreSectionLabelMatch(label: string, query: string): number {
  const normLabel = normalizeSectionText(label);
  const normQuery = normalizeSectionText(query);
  if (!normLabel || !normQuery) return 0;
  if (normLabel === normQuery) return 100;

  // Prevent compound prefix collisions: "pre-solo" must never match plain "solo" (and vice versa)
  const queryPreSolo = isPreSoloText(normQuery);
  const labelPreSolo = isPreSoloText(normLabel);
  if (queryPreSolo !== labelPreSolo) {
    if (queryPreSolo && /\bsolo\b/.test(normLabel)) return 0;
    if (labelPreSolo && /\bsolo\b/.test(normQuery)) return 15;
  }
  const queryPreChorus = isPreChorusText(normQuery);
  const labelPreChorus = isPreChorusText(normLabel);
  if (queryPreChorus !== labelPreChorus) {
    if (queryPreChorus && /\bchorus\b/.test(normLabel)) return 0;
    if (labelPreChorus && /\bchorus\b/.test(normQuery)) return 15;
  }

  if (normLabel.includes(normQuery) || normQuery.includes(normLabel)) return 85;

  for (const aliases of Object.values(SECTION_SYNONYMS)) {
    const queryInGroup = aliases.some((a) => normQuery === a || normQuery.includes(a));
    const labelInGroup = aliases.some((a) => normLabel === a || normLabel.includes(a));
    if (queryInGroup && labelInGroup) return 70;
  }

  const queryWords = normQuery.split(' ').filter((w) => w.length >= 3);
  let hits = 0;
  for (const w of queryWords) {
    if (normLabel.includes(w)) hits += 1;
  }
  return queryWords.length > 0 ? Math.round((hits / queryWords.length) * 50) : 0;
}

/** Returns true if a tab's bars contain a section marker matching `sectionQuery`. */
export function tabHasMatchingSection(bars: readonly TabBar[], sectionQuery: string): boolean {
  if (!sectionQuery.trim()) return false;
  return extractTabSectionSpans(bars).some(
    (span) => scoreSectionLabelMatch(span.label, sectionQuery) >= 60,
  );
}

/**
 * Resolves a requested section (e.g. "Solo") directly against synced tab bar timings.
 * Returns null if the tab has no matching section marker or missing timings.
 */
export function resolveSectionFromSyncedTab(
  sectionQuery: string,
  bars: readonly TabBar[],
  timings: readonly SyncedBarTiming[],
  durationSec: number,
  userOffsetSec = 0,
): ResolvedSongSection | null {
  if (!sectionQuery.trim() || bars.length === 0 || timings.length === 0 || durationSec <= 0) {
    return null;
  }

  const spans = extractTabSectionSpans(bars);
  let bestSpan: TabSectionSpan | null = null;
  let bestScore = 0;
  for (const span of spans) {
    const score = scoreSectionLabelMatch(span.label, sectionQuery);
    if (score > bestScore) {
      bestScore = score;
      bestSpan = span;
    }
  }
  if (!bestSpan || bestScore < 60) return null;

  const startTiming = timings[bestSpan.startBarIdx];
  const endTiming = timings[Math.min(timings.length - 1, bestSpan.endBarIdx)];
  if (!startTiming || !endTiming) return null;

  const startSec = Math.max(0, startTiming.start_sec - userOffsetSec);
  const endSec = Math.min(durationSec, Math.max(startSec + 1, endTiming.end_sec - userOffsetSec));
  const normalized = normalizeTrackLoopRange(startSec, endSec, durationSec);
  if (!normalized) return null;

  return {
    label: bestSpan.label,
    range: normalized,
    source: 'tab',
    startBarIndex: bestSpan.startBarIdx,
    endBarIndex: bestSpan.endBarIdx,
  };
}

/**
 * Fallback section locator when no synced tab has matching section labels:
 * - For "solo"/"lead": finds the highest-energy ~20s window on the lead/guitar stem in the
 *   middle-to-late section of the track (35%–88%), snapped cleanly to downbeats.
 * - For "intro"/"outro"/"chorus"/"verse"/"bridge": selects a beat-snapped structural window.
 */
export function estimateSongSectionFallback(
  sectionQuery: string,
  durationSec: number,
  effectiveBeats: readonly EffectiveBeat[],
  leadGuitarPeaks?: Float32Array,
): ResolvedSongSection | null {
  const norm = normalizeSectionText(sectionQuery);
  if (!norm || durationSec <= 4) return null;

  const beatsArg = effectiveBeats.length > 0 ? effectiveBeats : undefined;
  const label = sectionQuery.trim();

  if (norm.includes('intro') || norm.includes('opening')) {
    const range = normalizeTrackLoopRange(0, Math.min(durationSec, 18), durationSec, beatsArg);
    return range ? { label, range, source: 'structure-estimate' } : null;
  }

  if (norm.includes('outro') || norm.includes('ending')) {
    const start = Math.max(0, durationSec - 20);
    const range = normalizeTrackLoopRange(start, durationSec, durationSec, beatsArg);
    return range ? { label, range, source: 'structure-estimate' } : null;
  }

  const wantsPreSolo = isPreSoloText(norm);
  const wantsSolo = !wantsPreSolo && (norm.includes('solo') || norm.includes('lead'));

  // Solo / Pre-Solo detection via highest-energy contiguous window on lead guitar stem
  if (
    (wantsSolo || wantsPreSolo) &&
    leadGuitarPeaks &&
    leadGuitarPeaks.length >= 24
  ) {
    const windowSec = Math.min(24, Math.max(12, durationSec * 0.12));
    const windowBins = Math.max(4, Math.round((windowSec / durationSec) * leadGuitarPeaks.length));
    const minBin = Math.floor(leadGuitarPeaks.length * 0.35);
    const maxBin = Math.max(minBin + 1, Math.floor(leadGuitarPeaks.length * 0.88) - windowBins);

    let bestStartBin = minBin;
    let bestEnergy = -1;
    for (let i = minBin; i <= maxBin; i += 1) {
      let sum = 0;
      for (let k = 0; k < windowBins; k += 1) {
        sum += leadGuitarPeaks[i + k] ?? 0;
      }
      if (sum > bestEnergy) {
        bestEnergy = sum;
        bestStartBin = i;
      }
    }

    const soloStartSec = (bestStartBin / leadGuitarPeaks.length) * durationSec;
    const startSec = wantsPreSolo ? Math.max(0, soloStartSec - windowSec) : soloStartSec;
    const endSec = wantsPreSolo
      ? Math.max(startSec + 6, soloStartSec)
      : Math.min(durationSec, soloStartSec + windowSec);
    const range = normalizeTrackLoopRange(startSec, endSec, durationSec, beatsArg);
    if (range) return { label, range, source: 'stem-energy' };
  }

  // Generic structural estimate (pre-solo ~46%, solo ~60%, bridge ~55%, chorus ~32%, verse ~18%)
  const anchorRatio = wantsPreSolo
    ? 0.46
    : wantsSolo
      ? 0.6
      : norm.includes('bridge') || norm.includes('breakdown')
        ? 0.55
        : norm.includes('chorus') || norm.includes('hook')
          ? 0.32
          : 0.18;
  const startSec = durationSec * anchorRatio;
  const endSec = Math.min(durationSec, startSec + Math.min(22, durationSec * 0.12));
  const range = normalizeTrackLoopRange(startSec, endSec, durationSec, beatsArg);
  return range ? { label, range, source: 'structure-estimate' } : null;
}

/** Extracts an implied section name from a spoken title like "Pre-Solo of Seek and Destroy" if omitted. */
export function inferSectionFromTitle(title: string): string | undefined {
  const norm = normalizeSectionText(title);
  if (!norm) return undefined;
  const ordered: Array<[RegExp, string]> = [
    [/\b(pre\s*solo|presolo|before\s+(?:the\s+)?solo|solo\s+lead\s+in|pre\s+guitar\s+solo)\b/, 'Pre-Solo'],
    [/\b(pre\s*chorus|prechorus)\b/, 'Pre-Chorus'],
    [/\b(post\s*chorus|postchorus)\b/, 'Post-Chorus'],
    [/\b(outro\s+solo)\b/, 'Outro Solo'],
    [/\b(guitar\s+solo|lead\s+solo|main\s+solo|solo)\b/, 'Solo'],
    [/\b(main\s+riff|intro\s+riff|riff)\b/, 'Main Riff'],
    [/\b(intro|introduction|opening)\b/, 'Intro'],
    [/\b(chorus|hook|refrain)\b/, 'Chorus'],
    [/\b(verse)\b/, 'Verse'],
    [/\b(bridge|breakdown|interlude|middle\s+8)\b/, 'Bridge'],
    [/\b(outro|ending|coda)\b/, 'Outro'],
  ];
  for (const [pattern, label] of ordered) {
    if (pattern.test(norm)) return label;
  }
  return undefined;
}
