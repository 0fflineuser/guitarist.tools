import type { CagedShape, ScaleType } from './types';
import {
  NOTES,
  getBlueNoteIndex,
  getChordTones,
  getIntervalName,
  getPentatonicNotes,
  getScaleNotes,
  isInPrimaryShapeWindow,
} from './music';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningPitchClasses,
  type GuitarTuningConfig,
} from './tuning';
import { formatMidiNoteName, type FretHeatLevel, type FretNoteGetter, type FretNoteVariant } from './caged';

const SILENCE_RETRIGGER_MS = 150;
const ONSET_WINDOW_MS = 140;
const SAME_NOTE_MIN_GAP_MS = 95;
const CONSECUTIVE_CONFIRM_FRAMES = 2;

export interface NotePitchClassStat {
  readonly pitchClass: number;
  readonly noteName: string;
  readonly interval: string;
  readonly count: number;
  readonly percent: number;
  readonly inScale: boolean;
  readonly isRoot: boolean;
  readonly heatLevel: FretHeatLevel;
}

export interface ScaleHeatmapSnapshot {
  readonly totalPlayed: number;
  readonly inScaleCount: number;
  readonly outsideScaleCount: number;
  readonly inScaleAccuracyPct: number;
  readonly scaleDegreesHit: number;
  readonly scaleDegreesTotal: number;
  readonly countsByMidi: Readonly<Record<number, number>>;
  readonly countsByPitchClass: Readonly<Record<number, number>>;
  readonly maxMidiCount: number;
  readonly maxPitchClassCount: number;
  readonly pitchClassStats: readonly NotePitchClassStat[];
}

export interface ScaleHeatmapRenderOptions {
  readonly keyIndex: number;
  readonly scaleType: ScaleType;
  readonly shape: CagedShape | 'ALL';
  readonly labelMode: 'notes' | 'intervals';
  readonly showPentatonic: boolean;
  readonly showChord: boolean;
  readonly showBluesNote: boolean;
  readonly tuning?: GuitarTuningConfig;
  readonly snapshot: ScaleHeatmapSnapshot;
}

/** Maps a note's play count relative to the session peak count onto a 0–5 heatmap density level. */
export function computeHeatLevel(count: number, maxCount: number): FretHeatLevel {
  if (count <= 0 || maxCount <= 0) return 0;
  const ratio = count / maxCount;
  if (ratio <= 0.2) return 1;
  if (ratio <= 0.4) return 2;
  if (ratio <= 0.65) return 3;
  if (ratio <= 0.85) return 4;
  return 5;
}

function buildAllowedPitchClasses(keyIndex: number, scaleType: ScaleType, includeBluesNote: boolean): Set<number> {
  const allowed = new Set(getScaleNotes(keyIndex, scaleType));
  if (includeBluesNote) {
    allowed.add(getBlueNoteIndex(keyIndex));
  }
  return allowed;
}

/** Builds an immutable statistical snapshot from raw MIDI note play counts for a given key & scale. */
export function buildScaleHeatmapSnapshot(
  countsByMidi: Readonly<Record<number, number>>,
  keyIndex: number,
  scaleType: ScaleType,
  includeBluesNote = false,
): ScaleHeatmapSnapshot {
  const allowedSet = buildAllowedPitchClasses(keyIndex, scaleType, includeBluesNote);
  const countsByPitchClass: Record<number, number> = {};
  let totalPlayed = 0;
  let inScaleCount = 0;
  let outsideScaleCount = 0;
  let maxMidiCount = 0;

  for (const [midiKey, count] of Object.entries(countsByMidi)) {
    if (count <= 0) continue;
    const midi = Number(midiKey);
    const pc = ((midi % 12) + 12) % 12;
    totalPlayed += count;
    if (count > maxMidiCount) maxMidiCount = count;
    countsByPitchClass[pc] = (countsByPitchClass[pc] ?? 0) + count;
    if (allowedSet.has(pc)) {
      inScaleCount += count;
    } else {
      outsideScaleCount += count;
    }
  }

  let maxPitchClassCount = 0;
  for (const count of Object.values(countsByPitchClass)) {
    if (count > maxPitchClassCount) maxPitchClassCount = count;
  }

  let scaleDegreesHit = 0;
  for (const pc of allowedSet) {
    if ((countsByPitchClass[pc] ?? 0) > 0) scaleDegreesHit++;
  }

  const pitchClassStats: NotePitchClassStat[] = [];
  for (let offset = 0; offset < 12; offset++) {
    const pc = (keyIndex + offset) % 12;
    const count = countsByPitchClass[pc] ?? 0;
    const inScale = allowedSet.has(pc);
    if (!inScale && count === 0) continue;
    pitchClassStats.push({
      pitchClass: pc,
      noteName: NOTES[pc] ?? '',
      interval: getIntervalName(pc, keyIndex),
      count,
      percent: totalPlayed > 0 ? Math.round((count / totalPlayed) * 100) : 0,
      inScale,
      isRoot: pc === keyIndex % 12,
      heatLevel: computeHeatLevel(count, maxPitchClassCount),
    });
  }

  pitchClassStats.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.inScale !== b.inScale) return a.inScale ? -1 : 1;
    return ((a.pitchClass - keyIndex + 12) % 12) - ((b.pitchClass - keyIndex + 12) % 12);
  });

  return {
    totalPlayed,
    inScaleCount,
    outsideScaleCount,
    inScaleAccuracyPct: totalPlayed > 0 ? Math.round((inScaleCount / totalPlayed) * 100) : 0,
    scaleDegreesHit,
    scaleDegreesTotal: allowedSet.size,
    countsByMidi: { ...countsByMidi },
    countsByPitchClass,
    maxMidiCount,
    maxPitchClassCount,
    pitchClassStats,
  };
}

/**
 * Real-time note-event counter for Free Play Scale Heatmap sessions.
 * Debounces continuous pitch frames into musical note attacks (pitch transitions,
 * silence re-articulations, or explicit pick onsets) without inflating counts on sustained notes.
 */
export class ScaleHeatmapSession {
  private countsByMidi: Record<number, number> = {};
  private lastSampleAtMs = -Infinity;
  private candidateMidi: number | null = null;
  private candidateStreak = 0;
  private activeMidi: number | null = null;
  private lastCountedAtMs = -Infinity;
  private pendingOnsetAtMs = -Infinity;

  public reset(): void {
    this.countsByMidi = {};
    this.lastSampleAtMs = -Infinity;
    this.candidateMidi = null;
    this.candidateStreak = 0;
    this.activeMidi = null;
    this.lastCountedAtMs = -Infinity;
    this.pendingOnsetAtMs = -Infinity;
  }

  public recordOnset(atMs: number): void {
    this.pendingOnsetAtMs = atMs;
  }

  /**
   * Processes one live pitch sample. Returns `true` when a new distinct note hit was recorded.
   */
  public recordPitchSample(midiNote: number, atMs: number): boolean {
    const hadSilenceGap = atMs - this.lastSampleAtMs >= SILENCE_RETRIGGER_MS;
    this.lastSampleAtMs = atMs;

    if (hadSilenceGap) {
      this.activeMidi = null;
      this.candidateMidi = null;
      this.candidateStreak = 0;
    }

    if (this.candidateMidi === midiNote) {
      this.candidateStreak++;
    } else {
      this.candidateMidi = midiNote;
      this.candidateStreak = 1;
    }

    if (this.candidateStreak < CONSECUTIVE_CONFIRM_FRAMES) {
      return false;
    }

    const hasFreshOnset =
      atMs - this.pendingOnsetAtMs <= ONSET_WINDOW_MS &&
      atMs - this.lastCountedAtMs >= SAME_NOTE_MIN_GAP_MS;

    const isNewPitch = this.activeMidi !== midiNote;
    if (!isNewPitch && !hasFreshOnset) {
      return false;
    }

    this.activeMidi = midiNote;
    this.lastCountedAtMs = atMs;
    this.pendingOnsetAtMs = -Infinity;
    this.countsByMidi[midiNote] = (this.countsByMidi[midiNote] ?? 0) + 1;
    return true;
  }

  public getCountsByMidi(): Readonly<Record<number, number>> {
    return { ...this.countsByMidi };
  }

  public getSnapshot(keyIndex: number, scaleType: ScaleType, includeBluesNote = false): ScaleHeatmapSnapshot {
    return buildScaleHeatmapSnapshot(this.countsByMidi, keyIndex, scaleType, includeBluesNote);
  }
}

/** Creates a `<Fretboard>` note resolver that visualizes scale heatmap density and out-of-scale hits. */
export function createScaleHeatmapNoteGetter(options: ScaleHeatmapRenderOptions): FretNoteGetter {
  const {
    keyIndex,
    scaleType,
    shape,
    labelMode,
    showPentatonic,
    showChord,
    showBluesNote,
    tuning = DEFAULT_GUITAR_TUNING_CONFIG,
    snapshot,
  } = options;

  const stringRoots = getTuningPitchClasses(tuning);
  const scaleSet = buildAllowedPitchClasses(keyIndex, scaleType, showBluesNote);
  const pentatonicSet = new Set(getPentatonicNotes(keyIndex, scaleType));
  const chordSet = new Set(getChordTones(keyIndex, scaleType));
  const blueNote = getBlueNoteIndex(keyIndex);

  return (stringIndex, fret, midiNote) => {
    const stringRoot = stringRoots[stringIndex];
    if (stringRoot === undefined) return null;

    const noteIndex = (stringRoot + fret) % 12;
    const inWindow =
      shape === 'ALL' || isInPrimaryShapeWindow(stringIndex, fret, shape, keyIndex, scaleType);

    const isInScale = scaleSet.has(noteIndex);
    const playCount = snapshot.countsByMidi[midiNote] ?? 0;

    if (!inWindow) return null;
    if (!isInScale && playCount === 0) return null;

    const variant: FretNoteVariant =
      noteIndex === keyIndex
        ? 'root'
        : noteIndex === blueNote && (showBluesNote || scaleType === 'blues')
          ? 'blue'
          : 'scale';

    const noteName = NOTES[noteIndex] ?? '';
    const fullName = formatMidiNoteName(midiNote);
    const interval = getIntervalName(noteIndex, keyIndex);
    const heatLevel = computeHeatLevel(playCount, snapshot.maxMidiCount);
    const heatTone = isInScale ? 'in-scale' : 'outside';
    const pct = snapshot.totalPlayed > 0 ? Math.round((playCount / snapshot.totalPlayed) * 100) : 0;
    const countLabel =
      playCount === 0
        ? 'Not played yet'
        : `Played ${playCount} ${playCount === 1 ? 'time' : 'times'} (${pct}%)`;
    const scaleTag = isInScale ? 'In scale' : 'Outside scale';

    return {
      label: labelMode === 'intervals' ? interval : noteName,
      variant,
      isPentatonic: isInScale && showPentatonic && pentatonicSet.has(noteIndex),
      isChordTone: isInScale && showChord && chordSet.has(noteIndex),
      heatLevel,
      heatTone,
      playCount,
      tooltipDetail: `${fullName} (${interval}) · ${countLabel} · ${scaleTag}`,
      title: `${fullName} (${interval}) · fret ${fret} · ${countLabel} · ${scaleTag}`,
    };
  };
}
