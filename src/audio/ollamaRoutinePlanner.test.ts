import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlockFromPresetId, createWidgetBlock } from '../domain/routineWidgets';
import type { AvailableSongOption } from './geminiRoutinePlanner';
import {
  DEFAULT_OLLAMA_BASE_URL,
  getOllamaStatus,
  OLLAMA_ROUTINE_JSON_SCHEMA,
  planRoutineWithOllama,
  RECOMMENDED_OLLAMA_MODEL,
  resolveActiveOllamaModel,
} from './ollamaRoutinePlanner';

const SAMPLE_SONGS: readonly AvailableSongOption[] = [
  { id: 'job-trooper', title: 'The Trooper', artist: 'Iron Maiden', bpm: 160, source: 'extracted' },
  { id: 'job-diver', title: 'Holy Diver', artist: 'Dio', bpm: 92, source: 'extracted' },
];

describe('ollamaRoutinePlanner', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should resolve installed Ollama models matching exact, :latest, recommended, or fallback', () => {
    expect(resolveActiveOllamaModel(['llama3.2:3b', 'qwen3:4b'], 'qwen3:4b')).toBe('qwen3:4b');
    expect(resolveActiveOllamaModel(['gemma3:latest'], 'gemma3')).toBe('gemma3:latest');
    expect(resolveActiveOllamaModel(['llama3.2:3b', 'qwen3:4b'], 'missing:7b')).toBe(
      RECOMMENDED_OLLAMA_MODEL,
    );
    expect(resolveActiveOllamaModel(['deepseek-r1:latest'], 'qwen3:4b')).toBe('deepseek-r1:latest');
    expect(resolveActiveOllamaModel([], 'qwen3:4b')).toBeNull();
  });

  it('should call Ollama /api/chat with JSON Schema format, think:false, and strip <think> blocks', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: {
            role: 'assistant',
            content: `<think>Reasoning about guitar drills</think>${JSON.stringify({
              name: 'Gallop & Trooper',
              description: 'Tight gallop warmup into Iron Maiden',
              exercises: [
                {
                  title: 'CAGED Heatmap',
                  durationMin: 10,
                  widgetType: 'caged',
                  caged: { drillMode: 'heatmap', key: 'E', scaleType: 'minor' },
                },
                {
                  title: 'Galloping',
                  durationMin: 10,
                  widgetType: 'gallop',
                  gallop: { patternId: 'gallop', bpm: 145 },
                },
                {
                  title: 'The Trooper',
                  durationMin: 15,
                  widgetType: 'song',
                  song: { songQuery: 'The Trooper', playbackRate: 90 },
                },
              ],
            })}`,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const existing = createBlockFromPresetId('caged-heatmap')!;
    const result = await planRoutineWithOllama({
      baseUrl: DEFAULT_OLLAMA_BASE_URL,
      model: 'qwen3:4b',
      availableSongs: SAMPLE_SONGS,
      transcriptText: 'Add 10 minutes of galloping at 145 BPM and 15 minutes of The Trooper at 90%',
      existingWorkout: { name: 'Warmup', blocks: [existing] },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:11434/api/chat');
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body.model).toBe('qwen3:4b');
    expect(body.stream).toBe(false);
    expect(body.think).toBe(false);
    expect(body.format).toEqual(OLLAMA_ROUTINE_JSON_SCHEMA);

    const messages = body.messages as Array<{ role: string; content: string }>;
    expect(messages[1]?.content).toContain('CURRENT ROUTINE ON CANVAS');

    expect(result.model).toBe('qwen3:4b');
    expect(result.workout.blocks).toHaveLength(3);
    expect(result.workout.blocks[1]?.widget).toMatchObject({
      type: 'gallop',
      bpm: 145,
    });
    expect(result.workout.blocks[2]?.widget).toMatchObject({
      type: 'song',
      trackJobId: 'job-trooper',
      playbackRate: 0.9,
    });
  });

  it('should surface actionable Ollama errors on HTTP failures', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'model "qwen3:4b" not found' }), { status: 404 }),
    );

    await expect(
      planRoutineWithOllama({
        baseUrl: DEFAULT_OLLAMA_BASE_URL,
        model: 'qwen3:4b',
        availableSongs: SAMPLE_SONGS,
        transcriptText: '10 minutes of legato',
      }),
    ).rejects.toThrow(/qwen3:4b.*not found/i);
  });

  it('should report installed models from /api/tags in getOllamaStatus', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          models: [{ name: 'qwen3:4b' }, { name: 'llama3.2:3b' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const status = await getOllamaStatus();
    expect(status.running).toBe(true);
    expect(status.models).toEqual(['qwen3:4b', 'llama3.2:3b']);
    expect(status.recommendedModel).toBe(RECOMMENDED_OLLAMA_MODEL);
  });

  it('should auto-enable section looping and count-in for "Play the solo of [song]" requests', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: {
            role: 'assistant',
            content: JSON.stringify({
              name: 'The Trooper Solo Focus',
              exercises: [
                {
                  title: 'The Trooper Solo',
                  durationMin: 15,
                  widgetType: 'song',
                  song: {
                    songQuery: 'The Trooper',
                    sectionQuery: 'Solo',
                    playbackRate: 85,
                  },
                },
              ],
            }),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const result = await planRoutineWithOllama({
      baseUrl: DEFAULT_OLLAMA_BASE_URL,
      model: 'qwen3:4b',
      availableSongs: SAMPLE_SONGS,
      transcriptText: 'Play the solo of The Trooper at 85% speed for 15 minutes',
    });

    expect(result.workout.blocks[0]?.widget).toMatchObject({
      type: 'song',
      trackJobId: 'job-trooper',
      songTitle: 'The Trooper',
      sectionQuery: 'Solo',
      autoLoop: true,
      autoCountIn: true,
      playbackRate: 0.85,
    });
  });

  it('should send conversation history and infer unison bending when updating preceding exercises in-place', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: {
            role: 'assistant',
            content: JSON.stringify({
              name: 'Lead Technique Session',
              exercises: [
                {
                  title: 'CAGED Heatmap',
                  durationMin: 15,
                  widgetType: 'caged',
                  caged: { drillMode: 'heatmap', key: 'E', scaleType: 'minor-pentatonic' },
                },
                {
                  title: 'Galloping',
                  durationMin: 10,
                  widgetType: 'gallop',
                  gallop: { patternId: 'gallop', bpm: 130 },
                },
                {
                  title: 'Unison Bend',
                  durationMin: 10,
                  widgetType: 'bending',
                  bending: { intervalId: 'full' },
                },
              ],
            }),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const existingBlocks = [
      createWidgetBlock(
        { type: 'caged', drillMode: 'heatmap', keyIndex: 4, scaleType: 'minor-pentatonic', showPentatonic: true, showChord: false, showBluesNote: false },
        { id: 'b-1', title: 'CAGED Heatmap', durationMin: 15 },
      ),
      createWidgetBlock(
        { type: 'gallop', patternId: 'gallop', bpm: 130 },
        { id: 'b-2', title: 'Galloping', durationMin: 10 },
      ),
      createWidgetBlock(
        { type: 'bending', mode: 'regular', intervalId: 'full', precision: 'standard' },
        { id: 'b-3', title: 'Bending', durationMin: 10 },
      ),
    ];

    const result = await planRoutineWithOllama({
      baseUrl: DEFAULT_OLLAMA_BASE_URL,
      model: 'qwen3:4b',
      availableSongs: SAMPLE_SONGS,
      transcriptText: "Actually, instead of bending, let's do unison bend",
      existingWorkout: { name: 'Lead Technique Session', blocks: existingBlocks },
      conversationHistory: [
        {
          user: '15 minutes of caged heatmap, then galloping, then bending',
          assistantSummary: '1. "CAGED Heatmap" (15m, caged:heatmap); 2. "Galloping" (10m, gallop:gallop@130bpm); 3. "Bending" (10m, bending:regular/full)',
        },
      ],
    });

    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
    expect(body.messages[1]?.content).toContain('CONVERSATION HISTORY');
    expect(body.messages[1]?.content).toContain('UPDATE / REPLACE IN-PLACE');
    expect(body.messages[1]?.content).toContain('#3:');

    expect(result.workout.blocks).toHaveLength(3);
    expect(result.workout.blocks[2]?.widget).toMatchObject({
      type: 'bending',
      mode: 'unison',
    });
  });
});
