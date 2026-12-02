import { NOTES } from './music';

export type GuitarStringCount = 6 | 7 | 8;

export interface GuitarTuningConfig {
  readonly stringCount: GuitarStringCount;
  readonly presetId: string;
  /** Open-string MIDI pitches ordered high-to-low (index 0 = 1st/highest string ... stringCount-1 = lowest). */
  readonly midiNotes: readonly number[];
}

export interface GuitarTuningPreset {
  readonly id: string;
  readonly name: string;
  readonly stringCount: GuitarStringCount;
  /** High-to-low MIDI notes (index 0 = high e / 1st string). */
  readonly midiNotes: readonly number[];
}

export interface TunerStringSpec {
  readonly stringIndex: number; // 0 = highest string
  readonly note: string;
  readonly midi: number;
  readonly name: string; // '1st', '2nd', ..., '8th'
  readonly label: string; // e.g. 'E2', 'B1', 'F#1'
}

export const MIN_OPEN_STRING_MIDI = 21; // A0
export const MAX_OPEN_STRING_MIDI = 76; // E5

export const GUITAR_TUNING_PRESETS: readonly GuitarTuningPreset[] = [
  // 6-String Presets
  { id: '6-standard', name: 'Standard E', stringCount: 6, midiNotes: [64, 59, 55, 50, 45, 40] },
  { id: '6-drop-d', name: 'Drop D', stringCount: 6, midiNotes: [64, 59, 55, 50, 45, 38] },
  { id: '6-eb-standard', name: 'Eb Standard (Half-Step Down)', stringCount: 6, midiNotes: [63, 58, 54, 49, 44, 39] },
  { id: '6-d-standard', name: 'D Standard (Full-Step Down)', stringCount: 6, midiNotes: [62, 57, 53, 48, 43, 38] },
  { id: '6-drop-db', name: 'Drop C# / Db', stringCount: 6, midiNotes: [63, 58, 54, 49, 44, 37] },
  { id: '6-drop-c', name: 'Drop C', stringCount: 6, midiNotes: [62, 57, 53, 48, 43, 36] },
  { id: '6-c-standard', name: 'C Standard', stringCount: 6, midiNotes: [60, 55, 51, 46, 41, 36] },
  { id: '6-drop-b', name: 'Drop B', stringCount: 6, midiNotes: [61, 56, 52, 47, 42, 35] },
  { id: '6-dadgad', name: 'DADGAD', stringCount: 6, midiNotes: [62, 57, 55, 50, 45, 38] },
  { id: '6-open-g', name: 'Open G', stringCount: 6, midiNotes: [62, 59, 55, 50, 43, 38] },

  // 7-String Presets
  { id: '7-standard', name: 'Standard B', stringCount: 7, midiNotes: [64, 59, 55, 50, 45, 40, 35] },
  { id: '7-drop-a', name: 'Drop A', stringCount: 7, midiNotes: [64, 59, 55, 50, 45, 40, 33] },
  { id: '7-bb-standard', name: 'Bb Standard', stringCount: 7, midiNotes: [63, 58, 54, 49, 44, 39, 34] },
  { id: '7-drop-ab', name: 'Drop G# / Ab', stringCount: 7, midiNotes: [63, 58, 54, 49, 44, 39, 32] },
  { id: '7-a-standard', name: 'A Standard', stringCount: 7, midiNotes: [62, 57, 53, 48, 43, 38, 33] },
  { id: '7-drop-g', name: 'Drop G', stringCount: 7, midiNotes: [62, 57, 53, 48, 43, 38, 31] },

  // 8-String Presets
  { id: '8-standard', name: 'Standard F#', stringCount: 8, midiNotes: [64, 59, 55, 50, 45, 40, 35, 30] },
  { id: '8-drop-e', name: 'Drop E', stringCount: 8, midiNotes: [64, 59, 55, 50, 45, 40, 35, 28] },
  { id: '8-f-standard', name: 'F Standard', stringCount: 8, midiNotes: [63, 58, 54, 49, 44, 39, 34, 29] },
  { id: '8-drop-eb', name: 'Drop Eb', stringCount: 8, midiNotes: [63, 58, 54, 49, 44, 39, 34, 27] },
  { id: '8-e-standard', name: 'E Standard (Full-Step Down)', stringCount: 8, midiNotes: [62, 57, 53, 48, 43, 38, 33, 28] },
];

export const DEFAULT_GUITAR_TUNING_CONFIG: GuitarTuningConfig = {
  stringCount: 6,
  presetId: '6-standard',
  midiNotes: [64, 59, 55, 50, 45, 40],
};

const ORDINAL_NAMES = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'] as const;

/** Returns all built-in tuning presets for a given string count (6, 7, or 8). */
export function getTuningPresetsForStringCount(stringCount: GuitarStringCount): readonly GuitarTuningPreset[] {
  return GUITAR_TUNING_PRESETS.filter((p) => p.stringCount === stringCount);
}

/** Returns the default standard tuning config for a 6-, 7-, or 8-string guitar. */
export function getDefaultTuningForStringCount(stringCount: GuitarStringCount): GuitarTuningConfig {
  const preset =
    GUITAR_TUNING_PRESETS.find((p) => p.stringCount === stringCount) ?? GUITAR_TUNING_PRESETS[0]!;
  return {
    stringCount: preset.stringCount,
    presetId: preset.id,
    midiNotes: [...preset.midiNotes],
  };
}

/** Looks up a preset by ID and returns a fresh immutable `GuitarTuningConfig`. */
export function getTuningConfigByPresetId(presetId: string): GuitarTuningConfig | null {
  const preset = GUITAR_TUNING_PRESETS.find((p) => p.id === presetId);
  if (!preset) return null;
  return {
    stringCount: preset.stringCount,
    presetId: preset.id,
    midiNotes: [...preset.midiNotes],
  };
}

/** Finds a matching built-in preset ID for the given string count and MIDI array, or `'custom'`. */
export function matchTuningPresetId(
  stringCount: GuitarStringCount,
  midiNotes: readonly number[],
): string {
  const match = GUITAR_TUNING_PRESETS.find(
    (p) =>
      p.stringCount === stringCount &&
      p.midiNotes.length === midiNotes.length &&
      p.midiNotes.every((m, idx) => m === midiNotes[idx]),
  );
  return match ? match.id : 'custom';
}

/** Normalizes any partial/untrusted tuning object into a valid 6-, 7-, or 8-string `GuitarTuningConfig`. */
export function normalizeGuitarTuning(
  raw: Partial<GuitarTuningConfig> | null | undefined,
): GuitarTuningConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_GUITAR_TUNING_CONFIG;
  const count: GuitarStringCount =
    raw.stringCount === 7 || raw.stringCount === 8 ? raw.stringCount : 6;
  const fallback = getDefaultTuningForStringCount(count);

  if (Array.isArray(raw.midiNotes) && raw.midiNotes.length === count) {
    const cleanMidi = raw.midiNotes.map((m, idx) => {
      const num = typeof m === 'number' && Number.isFinite(m) ? Math.round(m) : fallback.midiNotes[idx]!;
      return Math.max(MIN_OPEN_STRING_MIDI, Math.min(MAX_OPEN_STRING_MIDI, num));
    });
    const matchedId = matchTuningPresetId(count, cleanMidi);
    return {
      stringCount: count,
      presetId: matchedId,
      midiNotes: cleanMidi,
    };
  }

  if (typeof raw.presetId === 'string') {
    const fromPreset = getTuningConfigByPresetId(raw.presetId);
    if (fromPreset && fromPreset.stringCount === count) return fromPreset;
  }

  return fallback;
}

/** Switches a tuning config to a new string count (6, 7, or 8), preserving top strings when switching cleanly. */
export function changeTuningStringCount(
  current: GuitarTuningConfig,
  nextCount: GuitarStringCount,
): GuitarTuningConfig {
  if (current.stringCount === nextCount) return current;
  return getDefaultTuningForStringCount(nextCount);
}

/** Updates a single open string's MIDI pitch immutably and resolves preset vs custom status. */
export function setTuningStringMidi(
  tuning: GuitarTuningConfig,
  stringIndex: number,
  nextMidi: number,
): GuitarTuningConfig {
  if (stringIndex < 0 || stringIndex >= tuning.stringCount) return tuning;
  const clamped = Math.max(MIN_OPEN_STRING_MIDI, Math.min(MAX_OPEN_STRING_MIDI, Math.round(nextMidi)));
  const midiNotes = tuning.midiNotes.map((m, idx) => (idx === stringIndex ? clamped : m));
  return {
    stringCount: tuning.stringCount,
    presetId: matchTuningPresetId(tuning.stringCount, midiNotes),
    midiNotes,
  };
}

/** Formats a MIDI note number as pitch + octave (e.g. `40 -> "E2"`, `30 -> "F#1"`). */
export function formatMidiNoteName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTES[pc] ?? 'C'}${octave}`;
}

/** Formats a MIDI note number as pitch class only (e.g. `40 -> "E"`, `30 -> "F#"`). */
export function formatMidiPitchClass(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  return NOTES[pc] ?? 'C';
}

/** Returns the open-string MIDI pitch for a given string index (0 = highest string). */
export function getStringOpenMidi(
  stringIndex: number,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): number {
  return tuning.midiNotes[stringIndex] ?? DEFAULT_GUITAR_TUNING_CONFIG.midiNotes[stringIndex] ?? 40;
}

/** Returns tab/fretboard string labels ordered high-to-low (index 0 = 1st/highest string). */
export function getTuningStringLabels(tuning: GuitarTuningConfig): string[] {
  const lowestPitchClass = formatMidiPitchClass(tuning.midiNotes[tuning.midiNotes.length - 1] ?? 40);
  return tuning.midiNotes.map((midi, idx) => {
    const pc = formatMidiPitchClass(midi);
    // Keep the classic lowercase 'e' on string 1 when it shares pitch class with a lower E string
    if (idx === 0 && pc === 'E' && lowestPitchClass === 'E') return 'e';
    if (idx === 0 && pc.length === 1 && tuning.midiNotes.slice(1).some((m) => formatMidiPitchClass(m) === pc)) {
      return pc.toLowerCase();
    }
    return pc;
  });
}

/** Returns open-string pitch classes (0–11) ordered high-to-low matching `tuning.midiNotes`. */
export function getTuningPitchClasses(tuning: GuitarTuningConfig): number[] {
  return tuning.midiNotes.map((m) => ((m % 12) + 12) % 12);
}

/** Returns open-string tuner descriptors ordered low-to-high (e.g. 6th..1st or 8th..1st). */
export function getTuningStringsLowToHigh(tuning: GuitarTuningConfig): TunerStringSpec[] {
  const specs: TunerStringSpec[] = [];
  for (let s = tuning.stringCount - 1; s >= 0; s--) {
    const midi = tuning.midiNotes[s] ?? 40;
    specs.push({
      stringIndex: s,
      note: formatMidiPitchClass(midi),
      midi,
      name: ORDINAL_NAMES[s] ?? `${s + 1}th`,
      label: formatMidiNoteName(midi),
    });
  }
  return specs;
}

/** Formats tuning open strings low-to-high (e.g. `"E A D G B E"`, `"B E A D G B E"`). */
export function formatTuningNotesLowToHigh(tuning: GuitarTuningConfig): string {
  return getTuningStringsLowToHigh(tuning)
    .map((s) => s.note)
    .join(' ');
}

/** Formats a readable tuning display label (e.g. `"Standard E (E A D G B E)"`, `"7-String Drop A (A E A D G B E)"`). */
export function formatTuningSummary(tuning: GuitarTuningConfig): string {
  const notes = formatTuningNotesLowToHigh(tuning);
  const preset = GUITAR_TUNING_PRESETS.find((p) => p.id === tuning.presetId);
  const countPrefix = tuning.stringCount === 6 ? '' : `${tuning.stringCount}-String `;
  const name = preset ? `${countPrefix}${preset.name}` : `${tuning.stringCount}-String Custom`;
  return `${name} (${notes})`;
}

/** Returns a concise tuning name without note list (e.g. `"Standard E"`, `"7-String Standard B"`). */
export function formatTuningShortName(tuning: GuitarTuningConfig): string {
  const preset = GUITAR_TUNING_PRESETS.find((p) => p.id === tuning.presetId);
  const countPrefix = tuning.stringCount === 6 ? '' : `${tuning.stringCount}-String `;
  return preset ? `${countPrefix}${preset.name}` : `${tuning.stringCount}-String Custom`;
}
