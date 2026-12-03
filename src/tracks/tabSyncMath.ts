import type { CustomTabDocument } from '../domain/tabBuilder';
import type { TabBar, TabTrackRole, UploadedTabSong } from '../domain/tabModel';
import type { GuitarTuningConfig } from '../domain/tuning';
import type { TabPos } from '../audio/guitarSynth';
import {
  extractTabSectionSpans,
  tabHasMatchingSection,
  type SongSectionOption,
} from './songSectionMath';

export interface SyncedTabCandidate {
  readonly key: string;
  readonly songId: string;
  readonly trackId: string;
  readonly title: string;
  readonly artist: string;
  readonly trackName: string;
  readonly role: TabTrackRole;
  readonly bpm: number;
  readonly tuning?: GuitarTuningConfig;
  readonly bars: readonly TabBar[];
  readonly source: 'tabs' | 'builder';
}

export interface SyncedBarTiming {
  readonly bar_index: number;
  readonly start_sec: number;
  readonly end_sec: number;
}

export interface TabSyncResult {
  readonly strategy: string;
  readonly stem_used: string;
  readonly confidence: number;
  readonly offset_sec: number;
  readonly audio_duration_sec: number;
  readonly tuning_cents?: number;
  readonly semitone_shift?: number;
  readonly beat_grid_scale?: number;
  readonly alignment_mode?: string;
  readonly tab_bars_count?: number;
  readonly song_measures_count?: number;
  readonly alignment_warnings?: readonly string[];
  readonly bars: readonly SyncedBarTiming[];
}

const NOISE_WORDS = new Set([
  'remastered',
  'remaster',
  'official',
  'video',
  'audio',
  'hq',
  'hd',
  '320kbs',
  '320kbps',
  'lyrics',
  'lyric',
  'live',
  'album',
  'version',
  'mp3',
  'mp4',
  'wav',
  'flac',
  'm4a',
  'the',
  'a',
  'an',
]);

/** Collects all playable tab tracks from both the Tabs Library and Tab Builder. */
export function collectAvailableTabCandidates(
  tabSongs: readonly UploadedTabSong[],
  customTabs: readonly CustomTabDocument[],
): SyncedTabCandidate[] {
  const candidates: SyncedTabCandidate[] = [];

  for (const song of tabSongs) {
    for (const track of song.tracks) {
      if (track.bars.length === 0) continue;
      candidates.push({
        key: `tabs:${song.id}:${track.id}`,
        songId: song.id,
        trackId: track.id,
        title: song.title,
        artist: song.artist,
        trackName: track.name,
        role: track.role,
        bpm: track.bpm || song.bpm || 120,
        tuning: track.tuning,
        bars: track.bars,
        source: 'tabs',
      });
    }
  }

  for (const doc of customTabs) {
    if (doc.bars.length === 0) continue;
    const role = doc.role ?? 'custom';
    candidates.push({
      key: `builder:${doc.id}`,
      songId: doc.id,
      trackId: doc.id,
      title: doc.title,
      artist: doc.artist,
      trackName: doc.trackName?.trim() || (role === 'rhythm' ? 'Rhythm Guitar' : role === 'lead' ? 'Lead Guitar' : role === 'solo' ? 'Solo Section' : 'Tab'),
      role,
      bpm: doc.bpm || 120,
      tuning: doc.tuning,
      bars: doc.bars,
      source: 'builder',
    });
  }

  return candidates;
}

export function normalizeSongTokens(raw: string): string[] {
  const stripped = raw
    .replace(/\[[^\]]*\]/g, ' ') // strip YouTube IDs like [FLTchCiC0T0]
    .replace(/\([^)]*remaster[^)]*\)/gi, ' ')
    .replace(/\.(mp3|mp4|wav|flac|m4a|ogg)$/i, ' ')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  return stripped
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !NOISE_WORDS.has(tok));
}

export function scoreTabCandidateMatch(
  songTitle: string,
  songArtist: string,
  candidate: SyncedTabCandidate,
): number {
  const queryTitleTokens = normalizeSongTokens(songTitle);
  const queryAllTokens = new Set([...queryTitleTokens, ...normalizeSongTokens(songArtist)]);
  const candTitleTokens = normalizeSongTokens(candidate.title);
  if (queryTitleTokens.length === 0 || candTitleTokens.length === 0) return 0;

  const queryJoined = [...queryAllTokens].join(' ');
  const candJoined = candTitleTokens.join(' ');

  let overlap = 0;
  for (const tok of candTitleTokens) {
    if (queryAllTokens.has(tok)) overlap += 1;
  }
  const candCoverage = overlap / candTitleTokens.length;
  const queryCoverage = overlap / Math.max(1, queryTitleTokens.length);
  let score = 0.72 * candCoverage + 0.28 * queryCoverage;

  if (candJoined.length >= 4 && queryJoined.includes(candJoined)) {
    score = Math.max(score, 0.92);
  }

  // Mild artist confirmation bonus when both artist fields are present
  const candArtistTokens = normalizeSongTokens(candidate.artist);
  if (candArtistTokens.length > 0) {
    const artistHit = candArtistTokens.some((tok) => queryAllTokens.has(tok));
    if (artistHit) score = Math.min(1.0, score + 0.08);
  }

  // Slightly prefer rhythm/full tracks as default play-along reference when tied
  if (candidate.role === 'rhythm') score += 0.005;

  return Math.min(1, score);
}

/** Finds the best matching existing tab track for an extracted song, or null if none match closely. */
export function findBestMatchingTabCandidate(
  songTitle: string,
  songArtist: string,
  candidates: readonly SyncedTabCandidate[],
  minScore = 0.62,
  preferredSection?: string,
): { readonly candidate: SyncedTabCandidate; readonly score: number } | null {
  let best: SyncedTabCandidate | null = null;
  let bestScore = 0;
  let bestRankScore = 0;
  const wantSolo = Boolean(
    preferredSection &&
      !/\bpre[\s-]*solo\b/i.test(preferredSection) &&
      /\b(solo|lead)\b/i.test(preferredSection),
  );

  for (const candidate of candidates) {
    const score = scoreTabCandidateMatch(songTitle, songArtist, candidate);
    let rankScore = score;
    if (score >= minScore && preferredSection?.trim()) {
      if (tabHasMatchingSection(candidate.bars, preferredSection)) {
        rankScore += 0.15;
      }
      if (wantSolo && (candidate.role === 'lead' || candidate.role === 'solo')) {
        rankScore += 0.08;
      }
    }
    if (rankScore > bestRankScore) {
      bestRankScore = rankScore;
      bestScore = score;
      best = candidate;
    }
  }

  if (!best || bestScore < minScore) return null;
  return { candidate: best, score: bestScore };
}

/**
 * Loads all distinct named song parts (e.g. Intro, Verse, Pre-Solo, Solo) from any saved tab
 * matching `songTitle` / `songArtist`, ordered chronologically with human bar ranges.
 */
export function collectSongSectionOptions(
  songTitle: string,
  songArtist: string,
  candidates: readonly SyncedTabCandidate[],
  minScore = 0.62,
): SongSectionOption[] {
  if (!songTitle.trim() || candidates.length === 0) return [];

  const matched = candidates
    .map((candidate) => ({
      candidate,
      score: scoreTabCandidateMatch(songTitle, songArtist, candidate),
    }))
    .filter((entry) => entry.score >= minScore)
    .sort((a, b) => b.score - a.score);

  const seen = new Set<string>();
  const sections: SongSectionOption[] = [];

  for (const { candidate } of matched) {
    const spans = extractTabSectionSpans(candidate.bars);
    for (const span of spans) {
      const value = span.label.trim();
      const key = value.toLowerCase();
      if (!value || seen.has(key)) continue;
      seen.add(key);

      const startBarNumber = candidate.bars[span.startBarIdx]?.barNumber ?? span.startBarIdx + 1;
      const endBarNumber = candidate.bars[span.endBarIdx]?.barNumber ?? span.endBarIdx + 1;
      const barRangeText =
        endBarNumber > startBarNumber
          ? `Bars ${startBarNumber}–${endBarNumber}`
          : `Bar ${startBarNumber}`;

      sections.push({
        value,
        label: `${value} (${barRangeText})`,
        source: 'tab',
        startBarNumber,
        endBarNumber,
      });
    }
  }

  return sections;
}

/**
 * Resolves the live `{ bar, step }` tab cursor for the current audio playback time using O(log N) search.
 * Snaps to the active column's `stepInBar` when a bar has sparse columns so the cursor never disappears
 * between notes, and uses a tiny epsilon so click-to-seek round-trips land on the exact clicked column.
 * Returns null during intros before bar 0 starts or after the final bar completes.
 */
export function resolveSyncedTabCursor(
  currentTimeSec: number,
  timings: readonly SyncedBarTiming[],
  bars: readonly TabBar[],
  userOffsetSec = 0,
): TabPos | null {
  if (timings.length === 0 || bars.length === 0) return null;
  const t = currentTimeSec + userOffsetSec;
  const first = timings[0]!;
  const last = timings[timings.length - 1]!;
  if (t < first.start_sec - 0.04 || t > last.end_sec + 0.15) return null;

  // Binary search for the rightmost bar with start_sec <= t (+ tiny epsilon for float precision)
  const searchTime = t + 1e-4;
  let lo = 0;
  let hi = timings.length - 1;
  let matchIdx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (timings[mid]!.start_sec <= searchTime) {
      matchIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const timing = timings[matchIdx]!;
  const bar = bars[timing.bar_index] ?? bars[matchIdx];
  if (!bar) return null;

  const stepsPerBar = Math.max(1, bar.stepsPerBar || bar.columns.length || 8);
  const barDuration = Math.max(0.05, timing.end_sec - timing.start_sec);
  const frac = Math.max(0, Math.min(0.9999, (t - timing.start_sec) / barDuration + 1e-4));
  const rawStep = Math.floor(frac * stepsPerBar);

  // Snap to the active column in sparse bars (e.g. quarter notes at steps 0, 4, 8, 12 in a 16-step bar)
  let step = rawStep;
  if (bar.columns.length > 0) {
    let activeColStep = bar.columns[0]!.stepInBar;
    for (let i = 0; i < bar.columns.length; i += 1) {
      const colStep = bar.columns[i]!.stepInBar;
      if (colStep <= rawStep) {
        activeColStep = colStep;
      } else {
        break;
      }
    }
    step = activeColStep;
  } else {
    step = 0;
  }

  return { bar: bar.index, step };
}

/** Converts a clicked tab position `{ bar, step }` back into the real song timestamp in seconds. */
export function resolveSyncedTabPositionToSeconds(
  pos: TabPos,
  timings: readonly SyncedBarTiming[],
  bars: readonly TabBar[],
  userOffsetSec = 0,
): number | null {
  const barArrayIdx = bars.findIndex((b) => b.index === pos.bar);
  const resolvedIdx = barArrayIdx >= 0 ? barArrayIdx : pos.bar;
  const bar = bars[resolvedIdx];
  const timing =
    timings[resolvedIdx] ??
    timings.find((entry) => entry.bar_index === resolvedIdx || entry.bar_index === pos.bar);
  if (!timing || !bar) return null;

  const stepsPerBar = Math.max(1, bar.stepsPerBar || bar.columns.length || 8);
  const frac = Math.max(0, Math.min(0.999, pos.step / stepsPerBar));
  const rawSec = timing.start_sec + frac * Math.max(0.05, timing.end_sec - timing.start_sec);
  return Math.max(0, rawSec - userOffsetSec);
}
