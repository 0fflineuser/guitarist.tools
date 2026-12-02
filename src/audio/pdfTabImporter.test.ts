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
  stitchParsedTabPages,
} from './pdfTabImporter';

describe('pdfTabImporter (Gemini 4 Hydrogen, structured bars, truncated recovery & 503 failover)', () => {
  it('uses Gemini 4 Hydrogen with 65536 maxOutputTokens, structured bar schema, and fallback models', () => {
    expect(GEMINI_TAB_MODEL).toBe('gemini-4-hydrogen');
    expect(GEMINI_FALLBACK_MODELS).toEqual([
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-3.8-flash',
      'gemini-4-argon',
    ]);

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
    expect(parsed.ascii).toContain('PM|');
    expect(parsed.ascii).toMatch(/A\s*\|0--/);
    expect(parsed.ascii).toMatch(/G\s*\|/);
  });

  it('preserves alternating per-note palm mutes (Seek And Destroy riff 2: E0 pm vs A7/A5/E7/E6 open)', () => {
    const raw = JSON.stringify({
      title: 'Seek And Destroy',
      artist: 'Metallica',
      bpm: 140,
      bars: [
        {
          steps: 8,
          notes: [
            { s: 6, f: 0, t: 0, k: 'pm' },
            { s: 5, f: 7, t: 1 },
            { s: 6, f: 0, t: 2, k: 'pm' },
            { s: 5, f: 5, t: 3 },
            { s: 6, f: 0, t: 4, k: 'pm' },
            { s: 6, f: 7, t: 5 },
            { s: 6, f: 0, t: 6, k: 'pm' },
            { s: 6, f: 6, t: 7 },
          ],
        },
      ],
    });

    const parsed = parseGeminiTabResponse(raw);
    const cols = parsed.bars[0]!.columns;
    expect(cols[0]!.isPalmMuted).toBe(true);
    expect(cols[1]!.isPalmMuted).toBe(false);
    expect(cols[2]!.isPalmMuted).toBe(true);
    expect(cols[3]!.isPalmMuted).toBe(false);
    expect(cols[4]!.isPalmMuted).toBe(true);
    expect(cols[5]!.isPalmMuted).toBe(false);
    expect(cols[6]!.isPalmMuted).toBe(true);
    expect(cols[7]!.isPalmMuted).toBe(false);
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
      const result = await importTabPdf(dummyFile, 'AIzaTestKey', (p) => statuses.push(p.message));

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[0]?.[0])).toContain('gemini-4-hydrogen');
      expect(String(fetchMock.mock.calls[1]?.[0])).toContain('gemini-4-neon');
      expect(result.model).toBe('gemini-4-neon');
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

  it('stitches page-by-page Vision OMR results preserving sustain bars, 5/4 beats, and mid-song tempo changes', () => {
    const pageReq = buildGeminiTabRequest('iVBORw0KGgo=', {
      mimeType: 'image/png',
      pageIndex: 1,
      totalPages: 5,
    });
    const dataPart = pageReq.contents[0]!.parts[1] as { inlineData: { mimeType: string } };
    expect(dataPart.inlineData.mimeType).toBe('image/png');
    expect((pageReq.contents[0]!.parts[0] as { text: string }).text).toContain('PAGE 2 of 5');

    const page1 = parseGeminiTabResponse(
      JSON.stringify({
        title: 'Run To The Hills',
        artist: 'Iron Maiden',
        bpm: 120,
        bars: [
          {
            barNumber: 5,
            section: 'Intro',
            steps: 16,
            notes: [
              { s: 1, f: 12, t: 0 },
              { s: 2, f: 15, t: 0, k: 'b' },
            ],
          },
        ],
      }),
    );

    const page2 = parseGeminiTabResponse(
      JSON.stringify({
        bars: [
          {
            barNumber: 24,
            beats: 5,
            steps: 10,
            notes: [{ s: 2, f: 8, t: 0 }],
          },
          {
            barNumber: 25,
            bpm: 180,
            steps: 8,
            sustain: true,
            notes: [],
          },
          {
            barNumber: 27,
            section: 'Verse 2',
            steps: 16,
            notes: [
              { s: 5, f: 5, t: 0, k: 'pm' },
              { s: 4, f: 7, t: 0, k: 'pm' },
            ],
          },
        ],
      }),
    );

    const stitched = stitchParsedTabPages([page1, page2]);
    expect(stitched.title).toBe('Run To The Hills');
    expect(stitched.bpm).toBe(120);
    expect(stitched.bars).toHaveLength(4);
    expect(stitched.bars.map((b) => b.index)).toEqual([0, 1, 2, 3]);
    expect(stitched.bars.map((b) => b.barNumber)).toEqual([5, 24, 25, 27]);
    expect(stitched.bars[1]!.beats).toBe(5);
    expect(stitched.bars[2]!.bpm).toBe(180);
    expect(stitched.bars[2]!.columns.every((c) => c.notes.length === 0)).toBe(true);
    expect(stitched.bars[3]!.section).toBe('Verse 2');
    expect(stitched.bars[3]!.columns[0]!.id).toBe('b3-s0');
  });

  it('routes non-vector/raster PDFs directly to Gemini Vision when an API key is configured', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      title: 'Supersonic',
                      artist: 'Oasis',
                      bpm: 104,
                      bars: [
                        {
                          barNumber: 5,
                          section: 'Intro',
                          steps: 8,
                          notes: [
                            { s: 5, f: 4, t: 0, d: 1 },
                            { s: 4, f: 4, t: 1, d: 1 },
                            { s: 3, f: 2, t: 2, d: 1, k: 'b' },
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
      const rasterFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'supersonic.pdf', {
        type: 'application/pdf',
      });
      const result = await importTabPdf(rasterFile, 'AIzaVisionKey');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(result.method).toBe('gemini-ai');
      expect(result.title).toBe('Supersonic');
      expect(result.bpm).toBe(104);
      expect(result.bars[0]!.section).toBe('Intro');
      expect(result.bars[0]!.columns[2]!.notes[0]!.technique).toBe('b');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
