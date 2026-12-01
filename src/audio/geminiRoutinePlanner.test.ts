import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildRoutinePlannerPrompt,
  GEMINI_ROUTINE_MODELS,
  matchAvailableSong,
  parseMusicalKeyIndex,
  parseRoutinePlannerResponse,
  planRoutineWithGemini,
  type AvailableSongOption,
} from './geminiRoutinePlanner';
import { createBlockFromPresetId } from '../domain/routineWidgets';

const SAMPLE_SONGS: readonly AvailableSongOption[] = [
  { id: 'job-trooper', title: 'The Trooper', artist: 'Iron Maiden', bpm: 160, source: 'extracted' },
  { id: 'job-diver', title: 'Holy Diver', artist: 'Dio', bpm: 92, source: 'extracted' },
  { id: 'the-trooper-ladder', title: 'The Trooper', artist: 'Iron Maiden', bpm: 160, source: 'ladder' },
];

describe('geminiRoutinePlanner', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should parse a multi-widget Gemini JSON response and match extracted songs', () => {
    const raw = `\`\`\`json
    {
      "transcript": "10 minutes of heatmap CAGED in A minor, 10 minutes of gallop at 135 BPM, 15 minutes of The Trooper at 85% speed",
      "name": "A Minor CAGED, Gallop & The Trooper",
      "description": "Balanced fretboard, picking, and Iron Maiden song session",
      "exercises": [
        {
          "title": "A Minor CAGED Heatmap",
          "durationMin": 10,
          "widgetType": "caged",
          "bpm": 95,
          "caged": { "drillMode": "heatmap", "key": "A", "scaleType": "minor-pentatonic" },
          "cues": ["Stay relaxed across all 5 boxes."]
        },
        {
          "title": "Gallop Precision",
          "durationMin": 10,
          "widgetType": "gallop",
          "gallop": { "patternId": "gallop", "bpm": 135 }
        },
        {
          "title": "The Trooper Practice",
          "durationMin": 15,
          "widgetType": "song",
          "song": { "songQuery": "The Trooper", "playbackRate": 85 }
        }
      ]
    }
    \`\`\``;

    const { transcript, workout } = parseRoutinePlannerResponse(raw, SAMPLE_SONGS);

    expect(transcript).toContain('The Trooper');
    expect(workout.name).toBe('A Minor CAGED, Gallop & The Trooper');
    expect(workout.source).toBe('voice');
    expect(workout.blocks).toHaveLength(3);

    expect(workout.blocks[0]?.widget).toMatchObject({
      type: 'caged',
      drillMode: 'heatmap',
      keyIndex: 9,
      scaleType: 'minor-pentatonic',
    });
    expect(workout.blocks[1]?.widget).toMatchObject({
      type: 'gallop',
      patternId: 'gallop',
      bpm: 135,
    });
    expect(workout.blocks[2]?.widget).toMatchObject({
      type: 'song',
      trackJobId: 'job-trooper',
      songTitle: 'The Trooper',
      artist: 'Iron Maiden',
      playbackRate: 0.85,
    });
  });

  it('should prefer extracted local songs over ladder catalog entries when matching by title', () => {
    const match = matchAvailableSong(undefined, 'the trooper', SAMPLE_SONGS);
    expect(match?.id).toBe('job-trooper');
    expect(match?.source).toBe('extracted');
  });

  it('should parse flat and sharp key names cleanly', () => {
    expect(parseMusicalKeyIndex('E')).toBe(4);
    expect(parseMusicalKeyIndex('F# minor')).toBe(6);
    expect(parseMusicalKeyIndex('Bb')).toBe(10);
    expect(parseMusicalKeyIndex(undefined, 9)).toBe(9);
  });

  it('should throw actionable errors on malformed JSON or empty exercise arrays', () => {
    expect(() => parseRoutinePlannerResponse('not-json', SAMPLE_SONGS)).toThrow(/unreadable/i);
    expect(() =>
      parseRoutinePlannerResponse(JSON.stringify({ name: 'Empty', exercises: [] }), SAMPLE_SONGS),
    ).toThrow(/No exercises/i);
  });

  it('should automatically fall back to the next Gemini model on HTTP 503', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Overloaded' } }), { status: 503 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        transcript: '10 minutes of legato climbs',
                        name: 'Legato Focus',
                        exercises: [
                          {
                            title: 'Legato Climb',
                            durationMin: 10,
                            widgetType: 'legato',
                            legato: { drillId: 'hammer-climb', baseFret: 9, stringIndex: 2 },
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const result = await planRoutineWithGemini({
      apiKey: 'AIza-test-key',
      availableSongs: SAMPLE_SONGS,
      transcriptText: '10 minutes of legato climbs',
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(GEMINI_ROUTINE_MODELS[0]);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(GEMINI_ROUTINE_MODELS[1]);
    expect(result.model).toBe(GEMINI_ROUTINE_MODELS[1]);
    expect(result.workout.blocks[0]?.widget).toMatchObject({
      type: 'legato',
      drillId: 'hammer-climb',
      baseFret: 9,
      stringIndex: 2,
    });
  });

  it('should include existing routine blocks in the prompt when updating a routine live', () => {
    const existingBlock = createBlockFromPresetId('caged-heatmap')!;
    const prompt = buildRoutinePlannerPrompt(
      SAMPLE_SONGS,
      'Add 10 minutes of galloping at 140 BPM',
      { name: 'Warmup', blocks: [existingBlock] },
    );

    expect(prompt).toContain('CURRENT ROUTINE ON CANVAS');
    expect(prompt).toContain('CAGED Heatmap');
    expect(prompt).toContain('Add 10 minutes of galloping at 140 BPM');
  });
});
