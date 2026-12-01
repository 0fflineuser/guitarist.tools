import type { BendIntervalId, BendMode, BendPrecisionId } from '../domain/bending';
import { LEGATO_DRILLS, type LegatoDrillId } from '../domain/legato';
import { NOTES } from '../domain/music';
import type { RhythmPatternId } from '../domain/rhythm';
import {
  createWidgetBlock,
  type CagedWidgetConfig,
  type ExerciseWidgetConfig,
  type ExerciseWidgetType,
  type GallopWidgetConfig,
  type SongWidgetConfig,
} from '../domain/routineWidgets';
import { clampSongPlaybackRate, DEFAULT_SONG_PLAYBACK_RATE } from '../domain/trackStudioPrefs';
import type { ScaleType, Workout, WorkoutBlock } from '../domain/types';
import { inferSectionFromTitle } from '../tracks/songSectionMath';

/** Ordered fast Gemini models for audio transcription & JSON routine planning. */
export const GEMINI_ROUTINE_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.8-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-hydrogen',
] as const;

const PER_MODEL_TIMEOUT_MS = 12_000;

export interface AvailableSongOption {
  readonly id: string;
  readonly title: string;
  readonly artist?: string;
  readonly bpm?: number;
  readonly source: 'extracted' | 'ladder';
}

export interface PlannedRoutineResult {
  readonly transcript: string;
  readonly workout: Workout;
  readonly model: string;
  readonly elapsedMs: number;
}

export interface RoutineChatTurn {
  readonly user: string;
  readonly assistantSummary: string;
}

interface RawGeminiExercise {
  title?: unknown;
  durationMin?: unknown;
  widgetType?: unknown;
  bpm?: unknown;
  cues?: unknown;
  gallop?: { patternId?: unknown; bpm?: unknown };
  bending?: { mode?: unknown; intervalId?: unknown; precision?: unknown };
  legato?: { drillId?: unknown; baseFret?: unknown; stringIndex?: unknown };
  caged?: {
    drillMode?: unknown;
    key?: unknown;
    keyIndex?: unknown;
    scaleType?: unknown;
    showPentatonic?: unknown;
    showChord?: unknown;
    showBluesNote?: unknown;
  };
  song?: {
    trackJobId?: unknown;
    songQuery?: unknown;
    artist?: unknown;
    playbackRate?: unknown;
    sectionQuery?: unknown;
    autoLoop?: unknown;
    autoCountIn?: unknown;
  };
}

interface RawGeminiRoutinePayload {
  transcript?: unknown;
  name?: unknown;
  description?: unknown;
  exercises?: unknown;
}

const NOTE_ALIASES: Readonly<Record<string, number>> = {
  c: 0,
  'c#': 1,
  db: 1,
  d: 2,
  'd#': 3,
  eb: 3,
  e: 4,
  f: 5,
  'f#': 6,
  gb: 6,
  g: 7,
  'g#': 8,
  ab: 8,
  a: 9,
  'a#': 10,
  bb: 10,
  b: 11,
};

const VALID_SCALE_TYPES: readonly ScaleType[] = [
  'minor',
  'major',
  'minor-pentatonic',
  'major-pentatonic',
  'blues',
  'dorian',
  'harmonic-minor',
];

const VALID_RHYTHM_PATTERNS: readonly RhythmPatternId[] = [
  'gallop',
  'reverse-gallop',
  'downpicking',
  'sixteenths',
];

const VALID_BEND_INTERVALS: readonly (BendIntervalId | 'mix')[] = [
  'quarter',
  'half',
  'full',
  'one-half',
  'two-step',
  'mix',
];

const VALID_BEND_PRECISIONS: readonly BendPrecisionId[] = ['standard', 'studio'];
const VALID_LEGATO_IDS: readonly LegatoDrillId[] = LEGATO_DRILLS.map((d) => d.id);

const ROUTINE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['name', 'exercises'],
  properties: {
    transcript: { type: 'STRING' },
    name: { type: 'STRING' },
    description: { type: 'STRING' },
    exercises: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['title', 'durationMin', 'widgetType'],
        properties: {
          title: { type: 'STRING' },
          durationMin: { type: 'INTEGER' },
          widgetType: {
            type: 'STRING',
            enum: ['caged', 'gallop', 'bending', 'legato', 'song', 'timer'],
          },
          bpm: { type: 'INTEGER' },
          cues: { type: 'ARRAY', items: { type: 'STRING' } },
          caged: {
            type: 'OBJECT',
            properties: {
              drillMode: { type: 'STRING', enum: ['shapes', 'heatmap'] },
              key: { type: 'STRING' },
              scaleType: { type: 'STRING', enum: [...VALID_SCALE_TYPES] },
              showPentatonic: { type: 'BOOLEAN' },
              showChord: { type: 'BOOLEAN' },
              showBluesNote: { type: 'BOOLEAN' },
            },
          },
          gallop: {
            type: 'OBJECT',
            properties: {
              patternId: { type: 'STRING', enum: [...VALID_RHYTHM_PATTERNS] },
              bpm: { type: 'INTEGER' },
            },
          },
          bending: {
            type: 'OBJECT',
            properties: {
              mode: { type: 'STRING', enum: ['regular', 'unison'] },
              intervalId: { type: 'STRING', enum: [...VALID_BEND_INTERVALS] },
              precision: { type: 'STRING', enum: [...VALID_BEND_PRECISIONS] },
            },
          },
          legato: {
            type: 'OBJECT',
            properties: {
              drillId: { type: 'STRING', enum: [...VALID_LEGATO_IDS] },
              baseFret: { type: 'INTEGER' },
              stringIndex: { type: 'INTEGER' },
            },
          },
          song: {
            type: 'OBJECT',
            properties: {
              trackJobId: { type: 'STRING' },
              songQuery: { type: 'STRING' },
              artist: { type: 'STRING' },
              playbackRate: { type: 'NUMBER' },
              sectionQuery: { type: 'STRING' },
              autoLoop: { type: 'BOOLEAN' },
              autoCountIn: { type: 'BOOLEAN' },
            },
          },
        },
      },
    },
  },
};

/** Resolves a key string like "A", "F#", or "Bb" (or numeric 0–11) into a 0–11 pitch-class index. */
export function parseMusicalKeyIndex(rawKey: unknown, rawIndex?: unknown): number {
  if (typeof rawIndex === 'number' && Number.isFinite(rawIndex)) {
    return ((Math.round(rawIndex) % 12) + 12) % 12;
  }
  if (typeof rawKey === 'string') {
    const cleaned = rawKey
      .trim()
      .toLowerCase()
      .replace(/\s+(major|minor|maj|min|pentatonic|blues).*$/, '');
    const exact = NOTE_ALIASES[cleaned];
    if (exact !== undefined) return exact;
    const prefix = NOTE_ALIASES[cleaned.slice(0, 2)] ?? NOTE_ALIASES[cleaned.slice(0, 1)];
    if (prefix !== undefined) return prefix;
  }
  return 4;
}

/** Normalizes fuzzy scale names ("A minor pentatonic", "harmonic minor", "blues") to a valid ScaleType. */
export function normalizeScaleType(raw: unknown): ScaleType {
  if (typeof raw !== 'string') return 'minor-pentatonic';
  const lowered = raw.trim().toLowerCase();
  if ((VALID_SCALE_TYPES as readonly string[]).includes(lowered)) {
    return lowered as ScaleType;
  }
  if (lowered.includes('harmonic')) return 'harmonic-minor';
  if (lowered.includes('dorian')) return 'dorian';
  if (lowered.includes('blues')) return 'blues';
  if (lowered.includes('major') && lowered.includes('pent')) return 'major-pentatonic';
  if (lowered.includes('pent')) return 'minor-pentatonic';
  if (lowered.includes('major')) return 'major';
  if (lowered.includes('minor')) return 'minor';
  return 'minor-pentatonic';
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Finds the closest extracted or catalog song matching an explicit ID or spoken song title. */
export function matchAvailableSong(
  trackJobId: unknown,
  songQuery: unknown,
  availableSongs: readonly AvailableSongOption[],
): AvailableSongOption | undefined {
  if (typeof trackJobId === 'string' && trackJobId.trim()) {
    const exactId = availableSongs.find((s) => s.id === trackJobId.trim());
    if (exactId) return exactId;
  }
  if (typeof songQuery !== 'string' || !songQuery.trim()) return undefined;
  const query = normalizeToken(songQuery);
  if (!query) return undefined;

  const queryWords = query.split(' ').filter((w) => w.length >= 2);
  let bestMatch: { song: AvailableSongOption; score: number } | undefined;

  for (const song of availableSongs) {
    const haystack = normalizeToken(`${song.title} ${song.artist ?? ''}`);
    const titleNorm = normalizeToken(song.title);
    let score = 0;
    if (titleNorm === query) score += 100;
    else if (titleNorm.includes(query) || query.includes(titleNorm)) score += 60;
    else {
      for (const word of queryWords) {
        if (haystack.includes(word)) score += 15;
      }
    }
    if (score > 0 && song.source === 'extracted') score += 20;
    if (score > 0 && (!bestMatch || score > bestMatch.score)) {
      bestMatch = { song, score };
    }
  }
  return bestMatch?.song;
}

function normalizeWidgetType(raw: unknown): ExerciseWidgetType {
  if (typeof raw !== 'string') return 'timer';
  const val = raw.trim().toLowerCase();
  if (val === 'gallop' || val === 'galloping' || val === 'rhythm' || val === 'picking') {
    return 'gallop';
  }
  if (val === 'bending' || val === 'bend' || val === 'bends') return 'bending';
  if (val === 'legato') return 'legato';
  if (val === 'caged' || val === 'cage' || val === 'scale' || val === 'heatmap') return 'caged';
  if (val === 'song' || val === 'track') return 'song';
  return 'timer';
}

function normalizeDurationMin(raw: unknown, fallback = 10): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(1, Math.min(90, Math.round(num)));
}

function normalizeBpm(raw: unknown, fallback = 120): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(40, Math.min(260, Math.round(num)));
}

function buildWidgetFromRaw(
  raw: RawGeminiExercise,
  availableSongs: readonly AvailableSongOption[],
): ExerciseWidgetConfig {
  const type = normalizeWidgetType(raw.widgetType);

  if (type === 'gallop') {
    const rawPattern = String(raw.gallop?.patternId ?? 'gallop').toLowerCase();
    const patternId: RhythmPatternId = (VALID_RHYTHM_PATTERNS as readonly string[]).includes(
      rawPattern,
    )
      ? (rawPattern as RhythmPatternId)
      : 'gallop';
    const bpm = normalizeBpm(raw.gallop?.bpm ?? raw.bpm, 130);
    return { type: 'gallop', patternId, bpm } satisfies GallopWidgetConfig;
  }

  if (type === 'bending') {
    const titleLower = String(raw.title ?? '').toLowerCase();
    const mode: BendMode =
      raw.bending?.mode === 'unison' ||
      (raw.bending?.mode !== 'regular' && titleLower.includes('unison'))
        ? 'unison'
        : 'regular';
    const rawInterval = String(raw.bending?.intervalId ?? 'full');
    const intervalId: BendIntervalId | 'mix' = (
      VALID_BEND_INTERVALS as readonly string[]
    ).includes(rawInterval)
      ? (rawInterval as BendIntervalId | 'mix')
      : 'full';
    const rawPrecision = String(raw.bending?.precision ?? 'standard');
    const precision: BendPrecisionId = (VALID_BEND_PRECISIONS as readonly string[]).includes(
      rawPrecision,
    )
      ? (rawPrecision as BendPrecisionId)
      : 'standard';
    return { type: 'bending', mode, intervalId, precision };
  }

  if (type === 'legato') {
    const rawDrill = String(raw.legato?.drillId ?? 'hammer-climb');
    const drillId: LegatoDrillId = (VALID_LEGATO_IDS as readonly string[]).includes(rawDrill)
      ? (rawDrill as LegatoDrillId)
      : 'hammer-climb';
    const baseFret = Math.max(1, Math.min(15, Math.round(Number(raw.legato?.baseFret) || 7)));
    const stringIndex = Math.max(0, Math.min(5, Math.round(Number(raw.legato?.stringIndex ?? 2))));
    return { type: 'legato', drillId, baseFret, stringIndex };
  }

  if (type === 'caged') {
    const titleLower = String(raw.title ?? '').toLowerCase();
    const drillMode =
      raw.caged?.drillMode === 'heatmap' ||
      (raw.caged?.drillMode !== 'shapes' && titleLower.includes('heat'))
        ? 'heatmap'
        : 'shapes';
    const keyIndex = parseMusicalKeyIndex(raw.caged?.key, raw.caged?.keyIndex);
    const scaleType = normalizeScaleType(raw.caged?.scaleType);
    return {
      type: 'caged',
      drillMode,
      keyIndex,
      scaleType,
      showPentatonic: raw.caged?.showPentatonic !== false,
      showChord: raw.caged?.showChord === true,
      showBluesNote: raw.caged?.showBluesNote === true,
    } satisfies CagedWidgetConfig;
  }

  if (type === 'song') {
    const matched = matchAvailableSong(
      raw.song?.trackJobId,
      raw.song?.songQuery ?? raw.title,
      availableSongs,
    );
    const rawRate = Number(raw.song?.playbackRate);
    const playbackRate =
      Number.isFinite(rawRate) && rawRate > 0
        ? clampSongPlaybackRate(rawRate > 2 ? rawRate / 100 : rawRate)
        : DEFAULT_SONG_PLAYBACK_RATE;
    const explicitSection =
      typeof raw.song?.sectionQuery === 'string' && raw.song.sectionQuery.trim()
        ? raw.song.sectionQuery.trim()
        : undefined;
    const sectionQuery =
      explicitSection ??
      (typeof raw.title === 'string' ? inferSectionFromTitle(raw.title) : undefined);
    const autoLoop =
      typeof raw.song?.autoLoop === 'boolean' ? raw.song.autoLoop : Boolean(sectionQuery);
    const autoCountIn =
      typeof raw.song?.autoCountIn === 'boolean' ? raw.song.autoCountIn : Boolean(sectionQuery);
    return {
      type: 'song',
      trackJobId: matched?.source === 'extracted' ? matched.id : undefined,
      songTitle:
        matched?.title ??
        (typeof raw.song?.songQuery === 'string' && raw.song.songQuery.trim()
          ? raw.song.songQuery.trim()
          : typeof raw.title === 'string' && raw.title.trim()
            ? raw.title.trim()
            : undefined),
      artist:
        matched?.artist ??
        (typeof raw.song?.artist === 'string' && raw.song.artist.trim()
          ? raw.song.artist.trim()
          : undefined),
      playbackRate,
      ...(sectionQuery ? { sectionQuery } : {}),
      ...(autoLoop ? { autoLoop: true } : {}),
      ...(autoCountIn ? { autoCountIn: true } : {}),
    } satisfies SongWidgetConfig;
  }

  return { type: 'timer' };
}

function stripJsonFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return fenced?.[1]?.trim() ?? trimmed;
}

/**
 * Parses Gemini's JSON response into a validated, widget-configured `Workout` and transcript.
 * Throws an actionable error if the payload contains no valid exercises (unless `allowEmpty` is set).
 */
export function parseRoutinePlannerResponse(
  rawText: string,
  availableSongs: readonly AvailableSongOption[],
  fallbackTranscript = '',
  allowEmpty = false,
): { transcript: string; workout: Workout } {
  const cleaned = stripJsonFences(rawText);
  let parsed: RawGeminiRoutinePayload;
  try {
    parsed = JSON.parse(cleaned) as RawGeminiRoutinePayload;
  } catch {
    throw new Error('Gemini returned an unreadable routine format. Please try again.');
  }

  const rawList = Array.isArray(parsed.exercises) ? (parsed.exercises as RawGeminiExercise[]) : [];
  if (rawList.length === 0 && !allowEmpty) {
    throw new Error(
      'No exercises were recognized in your instructions. Mention at least one drill or song.',
    );
  }

  const stamp = Date.now().toString(36);
  const blocks: WorkoutBlock[] = rawList.map((item, idx) => {
    const widget = buildWidgetFromRaw(item, availableSongs);
    const cues = Array.isArray(item.cues)
      ? item.cues.map((c) => String(c).trim()).filter(Boolean)
      : undefined;
    const rawTitle =
      typeof item.title === 'string' && item.title.trim() ? item.title.trim() : undefined;
    const defaultBpm = normalizeBpm(
      item.bpm ?? (widget.type === 'gallop' ? widget.bpm : undefined),
      widget.type === 'gallop' ? 130 : 100,
    );
    return createWidgetBlock(widget, {
      id: `vblk-${stamp}-${idx + 1}`,
      title: rawTitle,
      durationMin: normalizeDurationMin(item.durationMin, widget.type === 'song' ? 15 : 10),
      defaultBpm,
      cues: cues && cues.length > 0 ? cues : undefined,
    });
  });

  const transcript =
    typeof parsed.transcript === 'string' && parsed.transcript.trim()
      ? parsed.transcript.trim()
      : fallbackTranscript.trim();

  const workoutName =
    typeof parsed.name === 'string' && parsed.name.trim()
      ? parsed.name.trim()
      : `Daily Practice (${new Date().toLocaleDateString()})`;

  const description =
    typeof parsed.description === 'string' && parsed.description.trim()
      ? parsed.description.trim()
      : transcript || 'Voice-specified guitar practice routine';

  return {
    transcript,
    workout: {
      id: `voice-${stamp}-${Math.random().toString(36).slice(2, 6)}`,
      name: workoutName,
      description,
      source: 'voice',
      voiceTranscript: transcript || undefined,
      isPinned: true,
      blocks,
      updatedAt: new Date().toISOString(),
    },
  };
}

/** Summarizes a routine's exercise list into a compact turn record for conversational context. */
export function summarizeRoutineBlocks(blocks: readonly WorkoutBlock[]): string {
  if (blocks.length === 0) return '(empty routine)';
  return blocks
    .map((b, i) => {
      const widget = b.widget ?? { type: 'timer' };
      const detail =
        widget.type === 'bending'
          ? `bending:${widget.mode}/${widget.intervalId}`
          : widget.type === 'caged'
            ? `caged:${widget.drillMode}`
            : widget.type === 'gallop'
              ? `gallop:${widget.patternId}@${widget.bpm}bpm`
              : widget.type === 'song'
                ? `song:${widget.songTitle ?? b.title}${widget.sectionQuery ? ` [${widget.sectionQuery}]` : ''}`
                : widget.type;
      return `${i + 1}. "${b.title}" (${b.durationMin}m, ${detail})`;
    })
    .join('; ');
}

/** Builds a concise, low-latency prompt with available songs, current canvas routine, and recent conversation turns. */
export function buildRoutinePlannerPrompt(
  availableSongs: readonly AvailableSongOption[],
  transcriptText?: string,
  existingWorkout?: Pick<Workout, 'name' | 'blocks'>,
  conversationHistory?: readonly RoutineChatTurn[],
): string {
  const extractedOnly = availableSongs.filter((s) => s.source === 'extracted').slice(0, 25);
  const songsForPrompt = extractedOnly.length > 0 ? extractedOnly : availableSongs.slice(0, 10);
  const songLines =
    songsForPrompt.length > 0
      ? songsForPrompt
          .map(
            (s) =>
              `- id="${s.id}" title="${s.title}"${s.artist ? ` artist="${s.artist}"` : ''}${s.bpm ? ` bpm=${Math.round(s.bpm)}` : ''}`,
          )
          .join('\n')
      : '(none)';

  const recentTurns = (conversationHistory ?? []).slice(-6);
  const historySection =
    recentTurns.length > 0
      ? `\nCONVERSATION HISTORY (previous turns in this routine-building session):\n${recentTurns
          .map(
            (turn, idx) =>
              `Turn ${idx + 1} User: "${turn.user}"\nTurn ${idx + 1} Resulting routine: ${turn.assistantSummary}`,
          )
          .join('\n')}\n`
      : '';

  const existingSection =
    existingWorkout && existingWorkout.blocks.length > 0
      ? `\nCURRENT ROUTINE ON CANVAS (authoritative current state — keep untouched exercises verbatim in order):\nName: "${existingWorkout.name}"\n${existingWorkout.blocks
          .map(
            (b, i) =>
              `#${i + 1}: "${b.title}" (${b.durationMin}m, bpm=${b.defaultBpm}, widget=${JSON.stringify(b.widget ?? { type: 'timer' })})`,
          )
          .join('\n')}\n`
      : '';

  const inputSection = transcriptText
    ? `LATEST USER MESSAGE:\n"${transcriptText.trim()}"`
    : 'USER REQUEST: Transcribe the attached audio into "transcript" and build/update the routine.';

  return `Map the user's guitar practice instructions into the COMPLETE JSON routine using these widgets:
- "caged": { drillMode: "heatmap"|"shapes", key: ${NOTES.join('|')}, scaleType: ${VALID_SCALE_TYPES.join('|')} }
- "gallop": { patternId: "gallop"|"reverse-gallop"|"downpicking"|"sixteenths", bpm: 40-260 }
- "bending": { mode: "regular"|"unison", intervalId: "quarter"|"half"|"full"|"one-half"|"two-step"|"mix", precision: "standard"|"studio" } (use mode="unison" whenever the user mentions "unison bend" or "unison bends")
- "legato": { drillId: ${VALID_LEGATO_IDS.join('|')}, baseFret: 5|7|9|12, stringIndex: 0-5 }
- "song": { trackJobId (match AVAILABLE SONGS when possible), songQuery, artist, playbackRate: 0.5-1.25, sectionQuery (e.g. "Solo", "Intro", "Chorus", "Verse", "Bridge", "Outro" when user asks to play a specific part of a song), autoLoop: true (set true when sectionQuery is set), autoCountIn: true (set true when sectionQuery is set) }
- "timer": general drill

CONVERSATIONAL EDITING RULES (STRICT):
1. Always return the COMPLETE final "exercises" array in order (never return only the single edited exercise and drop the others).
2. UPDATE / REPLACE IN-PLACE: If the user revises, replaces, or corrects any preceding exercise (e.g. "actually, instead of bending, let's do unison bend", "change the last one to legato", "make the first exercise 20 minutes", "actually make galloping 150 BPM"), MODIFY that existing exercise in-place at its current position and KEEP all other exercises untouched. Do NOT append a duplicate exercise!
3. SELF-CORRECTION IN ONE MESSAGE: If the user corrects themselves inside the same message (e.g. "A, then B, then bending. Actually instead of bending, unison bend"), apply the correction so only the final intended exercises [A, B, unison bend] appear.
4. ADD / REMOVE / REORDER: Only add, remove, or reorder what the user asked; preserve every other exercise's duration, BPM, and widget config verbatim. Keep the existing routine name unless asked to rename or it is "New Practice Routine".

AVAILABLE SONGS:
${songLines}
${historySection}${existingSection}
${inputSection}`;
}

interface GeminiResponseJson {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
  }>;
  error?: { message?: string; status?: string };
}

function extractGeminiResponseText(payload: GeminiResponseJson): string {
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text ?? '')
    .join('')
    .trim();
}

function buildGenerationConfig(
  model: string,
  responseMimeType: 'application/json' | 'text/plain',
  includeSchema: boolean,
  includeThinking: boolean,
): Record<string, unknown> {
  const config: Record<string, unknown> = {
    temperature: 0.1,
    maxOutputTokens: 2048,
    responseMimeType,
  };
  if (includeSchema && responseMimeType === 'application/json') {
    config.responseSchema = ROUTINE_RESPONSE_SCHEMA;
  }
  if (includeThinking) {
    if (model.startsWith('gemini-2.5')) {
      config.thinkingConfig = { thinkingBudget: 0 };
    } else if (model.startsWith('gemini-3') || model.startsWith('gemini-4')) {
      config.thinkingConfig = { thinkingLevel: 'low' };
    }
  }
  return config;
}

async function fetchWithTimeout(
  url: string,
  body: string,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), PER_MODEL_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    return await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: controller.signal,
    });
  } finally {
    globalThis.clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function callGeminiWithFallback(
  apiKey: string,
  parts: readonly Record<string, unknown>[],
  responseMimeType: 'application/json' | 'text/plain',
  options?: { readonly includeSchema?: boolean; readonly signal?: AbortSignal },
): Promise<{ text: string; model: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('Add your Gemini API key in Settings first.');
  }

  const errors: string[] = [];
  for (const model of GEMINI_ROUTINE_MODELS) {
    if (options?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(cleanKey)}`;
    let includeThinking = true;
    let includeSchema = Boolean(options?.includeSchema);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const payload = JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: buildGenerationConfig(
          model,
          responseMimeType,
          includeSchema,
          includeThinking,
        ),
      });

      let response: Response;
      try {
        response = await fetchWithTimeout(url, payload, options?.signal);
      } catch (err) {
        if (options?.signal?.aborted) throw err;
        const isTimeout = err instanceof DOMException && err.name === 'AbortError';
        const reason = isTimeout
          ? `Request timed out after ${PER_MODEL_TIMEOUT_MS / 1000}s`
          : err instanceof Error
            ? err.message
            : 'Network error';
        errors.push(`${model}: ${reason}`);
        break;
      }

      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        try {
          const errJson = (await response.json()) as GeminiResponseJson;
          if (errJson.error?.message) detail = errJson.error.message;
        } catch {
          // Keep HTTP status fallback
        }

        // If a model rejects thinkingConfig or responseSchema with 400, retry once with minimal JSON config
        if (response.status === 400 && (includeThinking || includeSchema) && attempt === 0) {
          includeThinking = false;
          includeSchema = false;
          continue;
        }

        errors.push(`${model}: ${detail}`);
        if (response.status === 404 || response.status === 429 || response.status >= 500) {
          break;
        }
        throw new Error(`${model}: ${detail}`);
      }

      const json = (await response.json()) as GeminiResponseJson;
      const text = extractGeminiResponseText(json);
      if (text) {
        return { text, model };
      }
      errors.push(`${model}: Empty response`);
      break;
    }
  }

  throw new Error(errors[0] ?? 'Gemini request failed.');
}

/** Encodes a recorded audio Blob into base64 for Gemini `inlineData`. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Transcribes a short voice recording into plain English text via Gemini Audio STT. */
export async function transcribeVoiceWithGemini(options: {
  readonly apiKey: string;
  readonly audioBlob: Blob;
  readonly signal?: AbortSignal;
}): Promise<{ transcript: string; model: string }> {
  const base64 = await blobToBase64(options.audioBlob);
  const mimeType = (options.audioBlob.type || 'audio/wav').split(';')[0] ?? 'audio/wav';
  const { text, model } = await callGeminiWithFallback(
    options.apiKey,
    [
      {
        text: 'Transcribe this guitar practice routine request verbatim into plain English text. Preserve durations, BPMs, CAGED, heatmap, gallop, legato, bends, and song names. Return ONLY the transcript.',
      },
      { inlineData: { mimeType, data: base64 } },
    ],
    'text/plain',
    { signal: options.signal },
  );
  return { transcript: text.trim(), model };
}

/**
 * Generates a structured widget-based practice routine from voice audio and/or typed text
 * using the user's Gemini API key with low-latency thinking and structured JSON schema.
 */
export async function planRoutineWithGemini(options: {
  readonly apiKey: string;
  readonly availableSongs: readonly AvailableSongOption[];
  readonly transcriptText?: string;
  readonly audioBlob?: Blob | null;
  readonly existingWorkout?: Pick<Workout, 'name' | 'blocks'>;
  readonly conversationHistory?: readonly RoutineChatTurn[];
  readonly allowEmpty?: boolean;
  readonly signal?: AbortSignal;
}): Promise<PlannedRoutineResult> {
  const startedAt = performance.now();
  const prompt = buildRoutinePlannerPrompt(
    options.availableSongs,
    options.transcriptText,
    options.existingWorkout,
    options.conversationHistory,
  );
  const parts: Record<string, unknown>[] = [{ text: prompt }];

  if (options.audioBlob && options.audioBlob.size > 0 && !options.transcriptText?.trim()) {
    const base64 = await blobToBase64(options.audioBlob);
    const mimeType = (options.audioBlob.type || 'audio/wav').split(';')[0] ?? 'audio/wav';
    parts.push({ inlineData: { mimeType, data: base64 } });
  }

  const { text, model } = await callGeminiWithFallback(
    options.apiKey,
    parts,
    'application/json',
    { includeSchema: true, signal: options.signal },
  );
  const parsed = parseRoutinePlannerResponse(
    text,
    options.availableSongs,
    options.transcriptText ?? '',
    Boolean(options.allowEmpty),
  );
  return { ...parsed, model, elapsedMs: Math.round(performance.now() - startedAt) };
}
