import { describe, expect, it, vi } from 'vitest';
import {
  buildGeminiTabRequest,
  DEFAULT_FALLBACK_BPM,
  GEMINI_FALLBACK_MODELS,
  GEMINI_TAB_MODEL,
  importTabPdf,
  isRetryableGeminiStatus,
  parseGeminiTabResponse,
  resolveImportedBpm,
} from './pdfTabImporter';

describe('pdfTabImporter (Gemini 4 Hydrogen, structured bars, truncated recovery & 503 failover)', () => {
  it('uses Gemini 4 Hydrogen with 65536 maxOutputTokens, structured bar schema, and fallback models', () => {
    expect(GEMINI_TAB_MODEL).toBe('gemini-4-hydrogen');
    expect(GEMINI_FALLBACK_MODELS[0]).toBe('gemini-4-hydrogen');
    expect(GEMINI_FALLBACK_MODELS.length).toBe(4);
    expect(GEMINI_FALLBACK_MODELS.some((m) => m.includes('flash-lite'))).toBe(false);

    const payload = buildGeminiTabRequest('JVBERi0xLjQ=');
    expect(payload.generationConfig.responseMimeType).toBe('application/json');
    expect('responseSchema' in payload.generationConfig).toBe(true);
    expect('temperature' in payload.generationConfig).toBe(false);
    expect(payload.generationConfig.maxOutputTokens).toBe(65536);

    expect(isRetryableGeminiStatus(503)).toBe(true);
    expect(isRetryableGeminiStatus(429)).toBe(true);
    expect(isRetryableGeminiStatus(401)).toBe(false);
  });

  it('parses structured JSON bars (e.g. Seek And Destroy Intro) and generates clean 6-string ASCII', () => {
    const raw = JSON.stringify({
      title: 'Seek And Destroy',
      artist: 'Metallica',
      bpm: 140,
      bars: [
        {
          steps: 16,
          notes: [
            { s: 5, f: 0, t: 0, k: 'pm' },
            { s: 5, f: 0, t: 2, k: 'pm' },
            { s: 3, f: 7, t: 4, k: 'h' },
            { s: 3, f: 8, t: 5, k: 'p' },
            { s: 3, f: 7, t: 6 },
          ],
        },
      ],
    });

    const parsed = parseGeminiTabResponse(raw);
    expect(parsed.title).toBe('Seek And Destroy');
    expect(parsed.artist).toBe('Metallica');
    expect(parsed.bpm).toBe(140);
    expect(parsed.bars.length).toBe(1);
    expect(parsed.bars[0]!.stepsPerBar).toBe(16);
    expect(parsed.ascii).toContain('A|0--');
    expect(parsed.ascii).toContain('G|');
  });

  it('recovers complete bars even when a huge 250-bar structured JSON response is truncated mid-output', () => {
    const truncated =
      '{"title":"Seek And Destroy","artist":"Metallica","bpm":140,"bars":[{"steps":8,"notes":[{"s":5,"f":0,"t":0},{"s":4,"f":7,"t":2}]},{"steps":8,"notes":[{"s":5,"f":0,"t":0},{"s":4,"f":5,"t":4}]},{"steps":8,"notes":[{"s":6,"f":';
    const parsed = parseGeminiTabResponse(truncated);
    expect(parsed.title).toBe('Seek And Destroy');
    expect(parsed.bpm).toBe(140);
    expect(parsed.bars.length).toBe(2);
  });

  it('recovers escaped newlines when an ASCII JSON response is truncated mid-string', () => {
    const truncatedAsciiJson =
      '{"title":"Seek And Destroy","bpm":140,"ascii":"e|----------------|\\nB|----------------|\\nG|----------------|\\nD|----5---7-------|\\nA|----3---5-------|\\nE|0-0-------------|\\n\\ne|----';
    const parsed = parseGeminiTabResponse(truncatedAsciiJson);
    expect(parsed.title).toBe('Seek And Destroy');
    expect(parsed.bpm).toBe(140);
    expect(parsed.bars.length).toBe(1);
  });

  it('automatically fails over to the next Gemini model when Gemini 4 Hydrogen returns 503 UNAVAILABLE', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: 503, status: 'UNAVAILABLE', message: 'This model is currently experiencing high demand.' },
          }),
          { status: 503 },
        ),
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
                        title: 'Seek And Destroy',
                        artist: 'Metallica',
                        bpm: 140,
                        bars: [
                          {
                            steps: 8,
                            notes: [
                              { s: 5, f: 0, t: 0, k: 'pm' },
                              { s: 4, f: 7, t: 2 },
                            ],
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );

    vi.stubGlobal('fetch', fetchMock);
    try {
      const dummyFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'seek.pdf', {
        type: 'application/pdf',
      });
      const statuses: string[] = [];
      const result = await importTabPdf(dummyFile, 'AIzaTestKey', (s) => statuses.push(s));

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[0]?.[0])).toContain('gemini-4-hydrogen');
      expect(String(fetchMock.mock.calls[1]?.[0])).toContain('gemini-4-argon');
      expect(result.model).toBe('gemini-4-argon');
      expect(result.bpm).toBe(140);
      expect(result.bars.length).toBe(1);
      expect(statuses.some((s) => s.includes('503'))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps Base BPM optional and prefers PDF/Gemini detected tempo when blank', () => {
    expect(resolveImportedBpm('', 140)).toEqual({ bpm: 140, source: 'pdf' });
    expect(resolveImportedBpm('   ', undefined)).toEqual({ bpm: DEFAULT_FALLBACK_BPM, source: 'default' });
    expect(resolveImportedBpm('172', 140)).toEqual({ bpm: 172, source: 'override' });
    expect('error' in resolveImportedBpm('999', 140)).toBe(true);
    expect('error' in resolveImportedBpm('fast', 140)).toBe(true);
  });
});
