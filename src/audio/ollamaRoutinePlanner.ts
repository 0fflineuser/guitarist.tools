import { LEGATO_DRILLS } from '../domain/legato';
import { NOTES } from '../domain/music';
import type { ScaleType, Workout } from '../domain/types';
import {
  buildRoutinePlannerPrompt,
  parseRoutinePlannerResponse,
  type AvailableSongOption,
  type PlannedRoutineResult,
  type RoutineChatTurn,
} from './geminiRoutinePlanner';
import {
  downloadLocalModel,
  getLocalLlmStatus,
  localLlmChatJson,
  startLocalLlm,
} from './localModelsApi';
import { isTauriRuntime } from './nativeRhythmBridge';

export const RECOMMENDED_OLLAMA_MODEL = 'qwen3:4b';
export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';

export interface OllamaStatus {
  readonly installed: boolean;
  readonly running: boolean;
  readonly baseUrl: string;
  readonly models: readonly string[];
  readonly recommendedModel: string;
  readonly error: string | null;
  readonly engine?: 'llama-server' | 'ollama';
}

export interface OllamaPullProgress {
  readonly model: string;
  readonly status: string;
  readonly completed: number;
  readonly total: number;
  readonly percent: number | null;
}

/** Subscribes to live `ollama:pull-progress` Tauri events during model downloads. */
export async function subscribeOllamaPullProgress(
  onProgress: (progress: OllamaPullProgress) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<OllamaPullProgress>('ollama:pull-progress', (event) => {
    onProgress(event.payload);
  });
  return unlisten;
}

const VALID_SCALE_TYPES: readonly ScaleType[] = [
  'minor',
  'major',
  'minor-pentatonic',
  'major-pentatonic',
  'blues',
  'dorian',
  'harmonic-minor',
];

const VALID_LEGATO_IDS = LEGATO_DRILLS.map((d) => d.id);

/** Standard JSON Schema passed to Ollama's native `format` grammar constraint. */
export const OLLAMA_ROUTINE_JSON_SCHEMA = {
  type: 'object',
  required: ['name', 'exercises'],
  properties: {
    name: { type: 'string' },
    description: { type: 'string' },
    exercises: {
      type: 'array',
      items: {
        type: 'object',
        required: ['title', 'durationMin', 'widgetType'],
        properties: {
          title: { type: 'string' },
          durationMin: { type: 'integer' },
          widgetType: {
            type: 'string',
            enum: ['caged', 'gallop', 'bending', 'legato', 'song', 'timer'],
          },
          bpm: { type: 'integer' },
          cues: { type: 'array', items: { type: 'string' } },
          caged: {
            type: 'object',
            properties: {
              drillMode: { type: 'string', enum: ['shapes', 'heatmap'] },
              key: { type: 'string', enum: [...NOTES] },
              scaleType: { type: 'string', enum: [...VALID_SCALE_TYPES] },
              showPentatonic: { type: 'boolean' },
              showChord: { type: 'boolean' },
              showBluesNote: { type: 'boolean' },
            },
          },
          gallop: {
            type: 'object',
            properties: {
              patternId: {
                type: 'string',
                enum: ['gallop', 'reverse-gallop', 'downpicking', 'sixteenths'],
              },
              bpm: { type: 'integer' },
            },
          },
          bending: {
            type: 'object',
            properties: {
              mode: { type: 'string', enum: ['regular', 'unison'] },
              intervalId: {
                type: 'string',
                enum: ['quarter', 'half', 'full', 'one-half', 'two-step', 'mix'],
              },
              precision: { type: 'string', enum: ['standard', 'studio'] },
            },
          },
          legato: {
            type: 'object',
            properties: {
              drillId: { type: 'string', enum: VALID_LEGATO_IDS },
              baseFret: { type: 'integer' },
              stringIndex: { type: 'integer' },
            },
          },
          song: {
            type: 'object',
            properties: {
              trackJobId: { type: 'string' },
              songQuery: { type: 'string' },
              artist: { type: 'string' },
              playbackRate: { type: 'number' },
              sectionQuery: { type: 'string' },
              autoLoop: { type: 'boolean' },
              autoCountIn: { type: 'boolean' },
            },
          },
        },
      },
    },
  },
} as const;

const OLLAMA_SYSTEM_PROMPT =
  'You are a conversational guitar practice routine builder. Always output the COMPLETE final JSON routine matching the schema. When CURRENT ROUTINE ON CANVAS or CONVERSATION HISTORY is provided, apply the user\'s latest message as a conversational edit: if the user corrects or replaces an existing exercise ("actually, instead of bending, let\'s do unison bend", "change the last one", "make #1 20 minutes"), UPDATE that exercise in-place at its position without duplicating it and keep all untouched exercises verbatim. Output ONLY JSON.';

function normalizeModelMatches(installedModels: readonly string[], preferredModel: string): string | null {
  const target = preferredModel.trim().toLowerCase();
  if (!target) return installedModels[0] ?? null;
  const exact = installedModels.find((m) => m.toLowerCase() === target);
  if (exact) return exact;
  const withLatest = installedModels.find((m) => m.toLowerCase() === `${target}:latest`);
  if (withLatest) return withLatest;
  const prefix = installedModels.find((m) => m.toLowerCase().startsWith(target.split(':')[0] ?? target));
  return prefix ?? null;
}

/** Checks local Ollama status & installed models (CORS-free via Tauri IPC on Desktop). */
const BUNDLED_GGUF_ALIAS: Readonly<Record<string, string>> = {
  'qwen3:4b': 'qwen3-4b',
  'qwen3-4b': 'qwen3-4b',
  'qwen2.5:3b': 'qwen2.5-3b',
  'qwen2.5-3b': 'qwen2.5-3b',
};

function toBundledGgufId(modelName: string): string | null {
  return BUNDLED_GGUF_ALIAS[modelName.trim().toLowerCase()] ?? null;
}

/**
 * Inspects local routine LLM availability: prefers bundled `llama-server` (zero Ollama required)
 * on Desktop, while remaining fully compatible with an existing Ollama daemon.
 */
export async function getOllamaStatus(baseUrl = DEFAULT_OLLAMA_BASE_URL): Promise<OllamaStatus> {
  const cleanUrl = baseUrl.trim().replace(/\/+$/, '') || DEFAULT_OLLAMA_BASE_URL;
  if (isTauriRuntime()) {
    const [bundled, ollama] = await Promise.all([
      getLocalLlmStatus().catch(() => null),
      import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke<OllamaStatus>('get_ollama_status', { baseUrl: cleanUrl }))
        .catch(() => null),
    ]);

    if (bundled?.binaryAvailable) {
      const ggufAliases = bundled.installedModels.flatMap((id) => [id, id.replace('-', ':')]);
      const combinedModels = Array.from(new Set([...ggufAliases, ...(ollama?.models ?? [])]));
      if (bundled.installedModels.length > 0 || !ollama?.running) {
        return {
          installed: true,
          running: bundled.running || bundled.installedModels.length > 0 || Boolean(ollama?.running),
          baseUrl: cleanUrl,
          models: combinedModels,
          recommendedModel: RECOMMENDED_OLLAMA_MODEL,
          error: bundled.error,
          engine: 'llama-server',
        };
      }
    }

    if (ollama) {
      return { ...ollama, engine: 'ollama' };
    }
  }

  try {
    const res = await fetch(`${cleanUrl}/api/tags`);
    if (!res.ok) {
      return {
        installed: false,
        running: false,
        baseUrl: cleanUrl,
        models: [],
        recommendedModel: RECOMMENDED_OLLAMA_MODEL,
        error: `Ollama returned HTTP ${res.status}.`,
      };
    }
    const json = (await res.json()) as { models?: Array<{ name?: string }> };
    const models = (json.models ?? []).map((m) => m.name ?? '').filter(Boolean);
    return {
      installed: true,
      running: true,
      baseUrl: cleanUrl,
      models,
      recommendedModel: RECOMMENDED_OLLAMA_MODEL,
      error: null,
    };
  } catch {
    return {
      installed: false,
      running: false,
      baseUrl: cleanUrl,
      models: [],
      recommendedModel: RECOMMENDED_OLLAMA_MODEL,
      error: `Could not reach Ollama at ${cleanUrl}.`,
    };
  }
}

/** Starts bundled `llama-server` (if a GGUF is installed) or falls back to `ollama serve`. */
export async function startOllamaService(baseUrl = DEFAULT_OLLAMA_BASE_URL): Promise<OllamaStatus> {
  if (!isTauriRuntime()) {
    return getOllamaStatus(baseUrl);
  }
  const bundled = await getLocalLlmStatus().catch(() => null);
  if (bundled?.binaryAvailable && bundled.installedModels.length > 0) {
    await startLocalLlm(bundled.installedModels[0]!);
    return getOllamaStatus(baseUrl);
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<OllamaStatus>('start_ollama_service', { baseUrl });
}

/** Downloads a bundled GGUF model directly (no Ollama needed) or falls back to `ollama pull`. */
export async function pullOllamaModel(
  model = RECOMMENDED_OLLAMA_MODEL,
  baseUrl = DEFAULT_OLLAMA_BASE_URL,
): Promise<OllamaStatus> {
  if (!isTauriRuntime()) {
    throw new Error(`Run "ollama pull ${model}" in your terminal to install this model.`);
  }
  const bundled = await getLocalLlmStatus().catch(() => null);
  const ggufId = toBundledGgufId(model);
  if (bundled?.binaryAvailable && ggufId) {
    await downloadLocalModel(ggufId);
    return getOllamaStatus(baseUrl);
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<OllamaStatus>('pull_ollama_model', { model, baseUrl });
}

/** Picks the best installed Ollama model matching the user's preference, or null if none exist. */
export function resolveActiveOllamaModel(
  installedModels: readonly string[],
  preferredModel: string,
): string | null {
  const matched = normalizeModelMatches(installedModels, preferredModel);
  if (matched) return matched;
  const recommended = normalizeModelMatches(installedModels, RECOMMENDED_OLLAMA_MODEL);
  if (recommended) return recommended;
  return installedModels[0] ?? null;
}

/**
 * Translates natural-language routine instructions or follow-up edits into a structured
 * widget-based `Workout` using 100% local Ollama with native JSON Schema enforcement.
 */
export async function planRoutineWithOllama(options: {
  readonly baseUrl: string;
  readonly model: string;
  readonly availableSongs: readonly AvailableSongOption[];
  readonly transcriptText: string;
  readonly existingWorkout?: Pick<Workout, 'name' | 'blocks'>;
  readonly conversationHistory?: readonly RoutineChatTurn[];
  readonly allowEmpty?: boolean;
  readonly signal?: AbortSignal;
}): Promise<PlannedRoutineResult> {
  const startedAt = performance.now();
  const cleanText = options.transcriptText.trim();
  if (!cleanText) {
    throw new Error('Speak or type what you want to practice first.');
  }

  const userPrompt = buildRoutinePlannerPrompt(
    options.availableSongs,
    cleanText,
    options.existingWorkout,
    options.conversationHistory,
  );
  const cleanUrl = options.baseUrl.trim().replace(/\/+$/, '') || DEFAULT_OLLAMA_BASE_URL;
  let rawJson: string;

  if (isTauriRuntime()) {
    const bundled = await getLocalLlmStatus().catch(() => null);
    const preferredGguf = toBundledGgufId(options.model);
    const activeGguf =
      bundled?.binaryAvailable && bundled.installedModels.length > 0
        ? (preferredGguf && bundled.installedModels.includes(preferredGguf)
            ? preferredGguf
            : bundled.installedModels[0]!)
        : null;

    if (activeGguf) {
      rawJson = (
        await localLlmChatJson({
          modelId: activeGguf,
          systemPrompt: OLLAMA_SYSTEM_PROMPT,
          userPrompt,
          formatSchema: OLLAMA_ROUTINE_JSON_SCHEMA,
        })
      )
        .replace(/<think>[\s\S]*?<\/think>/g, '')
        .trim();
    } else {
      const { invoke } = await import('@tauri-apps/api/core');
      rawJson = await invoke<string>('ollama_chat_json', {
        baseUrl: cleanUrl,
        model: options.model,
        systemPrompt: OLLAMA_SYSTEM_PROMPT,
        userPrompt,
        formatSchema: OLLAMA_ROUTINE_JSON_SCHEMA,
      });
    }
  } else {
    const response = await fetch(`${cleanUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: options.signal,
      body: JSON.stringify({
        model: options.model,
        stream: false,
        think: false,
        format: OLLAMA_ROUTINE_JSON_SCHEMA,
        options: { temperature: 0.1, num_predict: 1536 },
        messages: [
          { role: 'system', content: OLLAMA_SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const err = (await response.json()) as { error?: string };
        if (err.error) detail = err.error;
      } catch {
        // Keep HTTP code
      }
      throw new Error(`Ollama (${options.model}): ${detail}`);
    }

    const payload = (await response.json()) as { message?: { content?: string } };
    rawJson = (payload.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  }

  const parsed = parseRoutinePlannerResponse(
    rawJson,
    options.availableSongs,
    cleanText,
    Boolean(options.allowEmpty),
  );
  return {
    ...parsed,
    model: options.model,
    elapsedMs: Math.round(performance.now() - startedAt),
  };
}
