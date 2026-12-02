import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  barsToAsciiTab,
  parseAsciiTabToBars,
  recomputeBarsMidiForTuning,
  structuredBarsToTabBars,
  type StructuredBarInput,
  type TabBar,
} from '../domain/tabModel';
import type { GuitarTuningConfig } from '../domain/tuning';
import {
  detectTabSystemsInRgba,
  renderAnnotatedSystemsCanvas,
} from './tabImageAnnotator';
import { parsePdfTabLocally } from './tabImport/localPdfTabEngine';
import { parseTuningLineFromText } from './tabImport/pdfXObjectExtractor';

/** Primary Gemini model ID for multimodal PDF tab transcription. */
export const GEMINI_TAB_MODEL = 'gemini-4-hydrogen';

/** Ordered fallback models tried automatically when the primary model returns 503/429/5xx. */
export const GEMINI_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-3.8-flash',
  'gemini-4-argon',
] as const;

export const DEFAULT_FALLBACK_BPM = 120;
const MIN_BPM = 40;
const MAX_BPM = 260;
const MAX_INLINE_PDF_BYTES = 18 * 1024 * 1024;
const GEMINI_MAX_OUTPUT_TOKENS = 65536;

export interface PdfImportProgress {
  phase: 'encoding' | 'connecting' | 'streaming' | 'parsing' | 'fallback' | 'done';
  model?: string;
  message: string;
  charsReceived?: number;
  barsDetected?: number;
  logs: string[];
}

export interface PdfTabParseResult {
  title?: string;
  artist?: string;
  bpm?: number;
  tuning?: GuitarTuningConfig;
  ascii: string;
  bars: TabBar[];
  method:
    | 'local-guitarpro'
    | 'local-musicxml'
    | 'local-vector-pdf'
    | 'local-omr-cnn'
    | 'local-pdf-text'
    | 'gemini-ai';
  model?: string;
  meanConfidence?: number;
  lowConfidenceCount?: number;
}

const GEMINI_PROMPT = `You are a precision guitar tablature optical music recognition (OMR) engine.
Transcribe EVERY measure visible in this image into a faithful, note-for-note JSON object.

STRICT READING RULES:
1. USE THE COLOR-CODED STRING LINE GUIDES (if present on the image):
   - Line 1 (top) = high e (Blue "1:e")
   - Line 2 = B (Green "2:B")
   - Line 3 = G (Gold "3:G")
   - Line 4 = D (Purple "4:D")
   - Line 5 = A (Teal "5:A")
   - Line 6 (bottom) = low E (Red "6:E")
   Verify the EXACT color & line number passing behind every single fret digit. Never shift digits up or down by one string!
2. EXACT RHYTHMIC GRID ("steps"), STEP INDEX ("t"), AND NOTE DURATION ("d"):
   - Inspect the stems, beams, double-beams (16th notes), flags, and dots underneath the staff.
   - Use "steps": 16 whenever a 4/4 bar has ANY 16th notes (double horizontal beam), gallops (8th + two 16ths -> t:0 d:2, t:2 d:1, t:3 d:1), or 16th-16th-8th figures (t:4 d:1, t:5 d:1, t:6 d:2).
   - Use "steps": 8 for pure 8th-note or quarter-note 4/4 bars (each 8th note has d:1, quarter note d:2, half note d:4, whole note d:8).
   - For 5/4 bars set "beats": 5 with "steps": 10 (8ths) or 20 (16ths); for 2/4 bars set "beats": 2 with "steps": 4 or 8.
   - ALWAYS provide "d" (duration in steps of that bar's grid) on every note so rhythm beams and sustain playback match the sheet music exactly!
   - Notes stacked vertically (chords / unison bends) MUST share the exact same step "t".
3. TIED NOTES & SUSTAIN ("tie": true):
   - When a curved tie arc connects a note to a parenthesized fret like "(7)" or "(5)" (either inside a bar or across a barline into beat 1 of the next bar), YOU MUST OUTPUT THAT TIED NOTE with "tie": true, its exact step "t", and its duration "d"!
   - Example: if Bar 1 ends with an 8th note on D-7 tied into Bar 2 beat 1 "(7)" (8th note), Bar 2 MUST start at t:0 with { "s": 4, "f": 7, "t": 0, "d": 1, "tie": true }, followed by the next 8th note at t:1!
   - If a tie arc connects to an empty beat stem inside a bar (e.g. an 8th note tied into beat 3's first 8th), output the tied note at that beat with "tie": true, "d": 2 (on a 16-step bar) or extend "d" to 4.
   - For a whole-bar held tied chord like "(5/5/3)", output those notes at t:0 with "d": steps and "tie": true.
4. PALM MUTING ("P.M.") — READ EXACT VERTICAL ALIGNMENT UNDER EACH NOTE:
   - Look straight DOWN from each note's rhythm stem to see whether "P.M." or its dashed extension ("P.M. - - - |") sits directly under THAT specific stem.
   - A lone "P.M." centered under ONE stem applies ONLY to that single note — NEVER to adjacent notes to its left or right!
   - NEVER smear "k": "pm" onto unmuted notes outside the dashed bracket.
5. TECHNIQUES ("k"):
   - Unison bends: keep the stationary upper string note without "k" and mark ONLY the bent lower string note with "k": "b" at the same step "t".
   - Mark EVERY articulation printed on or above the staff: bends ("b", including 1/4, 1/2, 3/4, 1, full, bend-release), hammer-ons ("h" on the origin note under an H slur or grace hammer-on), pull-offs ("p" on the origin note under a P slur), slides ("s" for / or \\ slide-in/out/legato), vibrato ("v" under wavy/sawtooth ~~~~ lines above the staff — include "v" even on sustained/tied notes!), and palm mutes ("pm").
   - NEVER mistake vocal lyrics printed below the rhythm beams for "P.M."!
6. METADATA & COMPLETENESS:
   - Read "title", "artist", initial "bpm", and per-bar "barNumber", "section" ("Intro", "Verse 1", "Pre-Chorus", "Chorus", "Solo 1", "Bridge", "Outro", etc. — including left-edge clipped headers like "erse 1" -> "Verse 1"), and mid-song "bpm" ("♩ = 180", "♩ = 208") whenever printed.
   - Skip ONLY multi-measure rest blocks before the guitar enters (e.g. a bold "4" rest bar). Transcribe EVERY playable or tied bar left-to-right, top-to-bottom without skipping repeats.

WORKED REFERENCE EXAMPLE (16th-16th-8th + cross-bar tie + exact single-note P.M.):
Bar 1 (steps:16, 4/4): Beat 1 = A-0(8th,pm), A-0(8th,pm); Beat 2 = G-7(16th,h) G-8(16th,p) G-7(8th tied into Beat 3); Beat 3 = (G-7)(tied 8th), A-0(8th,pm); Beat 4 = D-7(16th,h) D-8(16th,p) D-7(8th tied into Bar 2):
{"barNumber":1,"section":"Intro 1","bpm":140,"steps":16,"notes":[{"s":5,"f":0,"t":0,"d":2,"k":"pm"},{"s":5,"f":0,"t":2,"d":2,"k":"pm"},{"s":3,"f":7,"t":4,"d":1,"k":"h"},{"s":3,"f":8,"t":5,"d":1,"k":"p"},{"s":3,"f":7,"t":6,"d":2},{"s":3,"f":7,"t":8,"d":2,"tie":true},{"s":5,"f":0,"t":10,"d":2,"k":"pm"},{"s":4,"f":7,"t":12,"d":1,"k":"h"},{"s":4,"f":8,"t":13,"d":1,"k":"p"},{"s":4,"f":7,"t":14,"d":2}]}
Bar 2 (steps:8, all 8th notes): (D-7)(tied), A-0(pm), A-8(pm), A-7(pm), D-5(unmuted!), A-7(single P.M.!), G-5(unmuted!), D-7(unmuted!):
{"barNumber":2,"steps":8,"notes":[{"s":4,"f":7,"t":0,"d":1,"tie":true},{"s":5,"f":0,"t":1,"d":1,"k":"pm"},{"s":5,"f":8,"t":2,"d":1,"k":"pm"},{"s":5,"f":7,"t":3,"d":1,"k":"pm"},{"s":4,"f":5,"t":4,"d":1},{"s":5,"f":7,"t":5,"d":1,"k":"pm"},{"s":3,"f":5,"t":6,"d":1},{"s":4,"f":7,"t":7,"d":1}]}`;

const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING', description: 'Song title printed on page 1, if present.' },
    artist: { type: 'STRING', description: 'Artist or band name printed on page 1, if present.' },
    bpm: {
      type: 'INTEGER',
      description: 'Initial tempo in BPM (40-260) read from markings like "♩ = 140".',
    },
    bars: {
      type: 'ARRAY',
      description: 'Ordered list of every measure printed in this image.',
      items: {
        type: 'OBJECT',
        properties: {
          barNumber: { type: 'INTEGER', description: 'Printed measure number above the bar.' },
          steps: { type: 'INTEGER', description: 'Steps in this bar (8 or 16 for 4/4; 10/20 for 5/4; 4/8 for 2/4).' },
          beats: { type: 'INTEGER', description: 'Beats per bar if not 4/4 (e.g. 5 for 5/4, 2 for 2/4).' },
          bpm: { type: 'INTEGER', description: 'Mid-song tempo change printed above this bar, if any.' },
          section: { type: 'STRING', description: 'Printed section label above this bar (e.g. Intro 1, Verse 2, Chorus, Solo).' },
          sustain: { type: 'BOOLEAN', description: 'True when the bar only holds tied notes from the prior bar.' },
          notes: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                s: { type: 'INTEGER', description: 'String 1 (top/high e, Blue) to 6 (bottom/low E, Red).' },
                f: { type: 'INTEGER', description: 'Fret number 0..24.' },
                t: { type: 'INTEGER', description: '0-based step index inside the bar.' },
                d: { type: 'INTEGER', description: 'Duration in grid steps (e.g. on 16-step bar: 1=16th, 2=8th, 4=quarter; on 8-step bar: 1=8th, 2=quarter).' },
                tie: { type: 'BOOLEAN', description: 'True when this note is a tied sustain continuation printed in parentheses like (7).' },
                k: {
                  type: 'STRING',
                  description:
                    'Optional technique: h, p, b, s, v, or pm. Set "pm" STRICTLY on notes directly aligned with a printed P.M. label/dash; omit on unmuted notes.',
                },
              },
              required: ['s', 'f', 't'],
            },
          },
        },
        required: ['notes'],
      },
    },
  },
  required: ['bars'],
} as const;

function sanitizeBpm(value: unknown): number | undefined {
  if (typeof value === 'string' && /^\d{2,3}$/.test(value.trim())) {
    const n = Number(value.trim());
    return n >= MIN_BPM && n <= MAX_BPM ? n : undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return rounded >= MIN_BPM && rounded <= MAX_BPM ? rounded : undefined;
}

/**
 * Resolves the final track BPM from an optional user override and the PDF/AI-detected tempo.
 * Leaves BPM optional when empty so Gemini's extracted tempo takes precedence.
 */
export function resolveImportedBpm(
  userOverrideInput: string,
  detectedBpm?: number,
): { bpm: number; source: 'override' | 'pdf' | 'default' } | { error: string } {
  const trimmed = userOverrideInput.trim();
  if (trimmed.length > 0) {
    if (!/^\d+$/.test(trimmed)) {
      return {
        error: `Base BPM must be a whole number between ${MIN_BPM} and ${MAX_BPM}, or left blank to auto-detect.`,
      };
    }
    const parsed = Number(trimmed);
    if (parsed < MIN_BPM || parsed > MAX_BPM) {
      return { error: `Base BPM must be between ${MIN_BPM} and ${MAX_BPM} BPM.` };
    }
    return { bpm: parsed, source: 'override' };
  }
  const cleanDetected = sanitizeBpm(detectedBpm);
  if (cleanDetected !== undefined) {
    return { bpm: cleanDetected, source: 'pdf' };
  }
  return { bpm: DEFAULT_FALLBACK_BPM, source: 'default' };
}

/** Builds a Gemini generateContent payload tailored to Gemini 4 or Gemini 3.x models (PDF or high-res page PNG). */
export function buildGeminiTabRequest(
  base64Data: string,
  opts: {
    model?: string;
    minimal?: boolean;
    mimeType?: 'application/pdf' | 'image/png';
    pageIndex?: number;
    totalPages?: number;
  } = {},
) {
  const model = opts.model ?? GEMINI_TAB_MODEL;
  const isGemini4 = model.startsWith('gemini-4');
  const mimeType = opts.mimeType ?? 'application/pdf';

  const generationConfig: Record<string, unknown> = {
    responseMimeType: 'application/json',
    maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
  };

  if (!opts.minimal) {
    generationConfig.responseSchema = GEMINI_RESPONSE_SCHEMA;
    if (isGemini4) {
      generationConfig.thinkingConfig = {
        thinkingLevel: mimeType === 'image/png' ? 'medium' : 'low',
      };
    }
  }

  const pageScopeHint =
    opts.pageIndex !== undefined && opts.totalPages !== undefined
      ? `\n\nPAGE CONTEXT: You are transcribing PAGE ${opts.pageIndex + 1} of ${opts.totalPages}. Transcribe EVERY measure visible on this single page in exact order from top-left to bottom-right.`
      : '';

  return {
    contents: [
      {
        role: 'user',
        parts: [
          { text: `${GEMINI_PROMPT}${pageScopeHint}` },
          { inlineData: { mimeType, data: base64Data } },
        ],
      },
    ],
    generationConfig,
  };
}

/** Returns true when an HTTP status warrants automatic failover to the next Gemini model. */
export function isRetryableGeminiStatus(status: number): boolean {
  return status === 429 || status === 404 || status === 500 || status === 502 || status === 503 || status === 504;
}

function extractBpmFromRawText(text: string): number | undefined {
  const bpmMatch =
    text.match(/(?:tempo|bpm|♩|q)\s*[:=]?\s*(\d{2,3})/i) ??
    text.match(/\b(\d{2,3})\s*bpm\b/i);
  return bpmMatch ? sanitizeBpm(Number(bpmMatch[1])) : undefined;
}

function unescapeJsonString(raw: string): string {
  return raw
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\\t/g, '  ')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

function extractStringField(text: string, field: string): string | undefined {
  const re = new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`);
  const m = re.exec(text);
  return m?.[1] ? unescapeJsonString(m[1]).trim() : undefined;
}

function extractNumberField(text: string, field: string): number | undefined {
  const re = new RegExp(`"${field}"\\s*:\\s*(\\d+(?:\\.\\d+)?)`);
  const m = re.exec(text);
  return m?.[1] ? Number(m[1]) : undefined;
}

/**
 * Recovers every complete structured bar object from a truncated `"bars": [...]` JSON payload
 * so even huge 250+ bar PDFs never fail if the model hits its token limit mid-response.
 */
function recoverTruncatedStructuredBars(text: string): StructuredBarInput[] {
  const barsKeyIdx = text.indexOf('"bars"');
  if (barsKeyIdx < 0) return [];
  const arrStart = text.indexOf('[', barsKeyIdx);
  if (arrStart < 0) return [];

  const recovered: StructuredBarInput[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let objStart = -1;

  for (let i = arrStart + 1; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && objStart >= 0) {
        const slice = text.slice(objStart, i + 1);
        try {
          const obj = JSON.parse(slice) as StructuredBarInput;
          if (obj && Array.isArray(obj.notes)) recovered.push(obj);
        } catch {
          // Skip malformed slice
        }
        objStart = -1;
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
  }

  return recovered;
}

/** Recovers partial `"ascii": "..."` content even when the JSON string was truncated before its closing quote. */
function recoverTruncatedAscii(text: string): string {
  const keyMatch = /"ascii"\s*:\s*"/.exec(text);
  if (keyMatch) {
    const start = keyMatch.index + keyMatch[0].length;
    const rawSlice = text.slice(start).replace(/"\s*,?\s*\}[\s\S]*$/, '');
    return unescapeJsonString(rawSlice).trim();
  }
  return unescapeJsonString(text).trim();
}

interface ParsedGeminiPayload {
  title?: string;
  artist?: string;
  bpm?: number | string;
  bars?: StructuredBarInput[];
  ascii?: string;
}

/** Parses and validates structured JSON bars OR ASCII tab payloads (including truncated responses) from Gemini. */
export function parseGeminiTabResponse(rawText: string, model: string = GEMINI_TAB_MODEL): PdfTabParseResult {
  const cleaned = rawText
    .replace(/^```(?:json|text|tab)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  let title: string | undefined;
  let artist: string | undefined;
  let bpm: number | undefined;
  let parsedObj: ParsedGeminiPayload | null = null;

  try {
    parsedObj = JSON.parse(cleaned) as ParsedGeminiPayload;
  } catch {
    const jsonSlice = cleaned.match(/\{[\s\S]*\}/);
    if (jsonSlice) {
      try {
        parsedObj = JSON.parse(jsonSlice[0]) as ParsedGeminiPayload;
      } catch {
        parsedObj = null;
      }
    }
  }

  if (parsedObj) {
    title = parsedObj.title?.trim() || undefined;
    artist = parsedObj.artist?.trim() || undefined;
    bpm = sanitizeBpm(parsedObj.bpm);

    if (Array.isArray(parsedObj.bars) && parsedObj.bars.length > 0) {
      const bars = structuredBarsToTabBars(parsedObj.bars);
      if (bars.length > 0) {
        return {
          title,
          artist,
          bpm,
          ascii: barsToAsciiTab(bars),
          bars,
          method: 'gemini-ai',
          model,
        };
      }
    }

    if (typeof parsedObj.ascii === 'string' && parsedObj.ascii.trim().length > 0) {
      const ascii = unescapeJsonString(parsedObj.ascii).trim();
      const bars = parseAsciiTabToBars(ascii);
      if (bars.length > 0) {
        return {
          title,
          artist,
          bpm: bpm ?? extractBpmFromRawText(ascii),
          ascii,
          bars,
          method: 'gemini-ai',
          model,
        };
      }
    }
  }

  title = title ?? extractStringField(cleaned, 'title');
  artist = artist ?? extractStringField(cleaned, 'artist');
  bpm = bpm ?? sanitizeBpm(extractNumberField(cleaned, 'bpm'));

  const recoveredRawBars = recoverTruncatedStructuredBars(cleaned);
  if (recoveredRawBars.length > 0) {
    const bars = structuredBarsToTabBars(recoveredRawBars);
    if (bars.length > 0) {
      return {
        title,
        artist,
        bpm,
        ascii: barsToAsciiTab(bars),
        bars,
        method: 'gemini-ai',
        model,
      };
    }
  }

  const recoveredAscii = recoverTruncatedAscii(cleaned);
  const asciiBars = parseAsciiTabToBars(recoveredAscii);
  if (asciiBars.length > 0) {
    return {
      title,
      artist,
      bpm: bpm ?? extractBpmFromRawText(recoveredAscii),
      ascii: recoveredAscii,
      bars: asciiBars,
      method: 'gemini-ai',
      model,
    };
  }

  const preview = cleaned.slice(0, 220).replace(/\s+/g, ' ');
  throw new Error(`${model} responded, but no playable guitar bars were recognized. Preview: "${preview}"`);
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const parts: string[] = [];
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunk)));
  }
  return btoa(parts.join(''));
}

function formatApiErrorDetail(status: number, bodyText: string): string {
  try {
    const errObj = JSON.parse(bodyText) as { error?: { message?: string; status?: string } };
    if (errObj.error?.message) {
      return `${errObj.error.status ?? status}: ${errObj.error.message}`;
    }
  } catch {
    // Fall back to raw snippet
  }
  return bodyText.slice(0, 260);
}

interface GeminiCandidateChunk {
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
  }>;
}

function extractTextFromChunkObj(obj: GeminiCandidateChunk): { text: string; finishReason?: string } {
  const candidate = obj.candidates?.[0];
  const textParts = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text ?? '');
  return { text: textParts.join(''), finishReason: candidate?.finishReason };
}

/**
 * Posts to Gemini's `:streamGenerateContent?alt=sse` endpoint and streams live
 * chunk-by-chunk progress (characters received & bars detected) back to the UI.
 * Also handles standard non-SSE JSON responses transparently.
 */
async function streamGeminiPdf(
  model: string,
  apiKey: string,
  payload: ReturnType<typeof buildGeminiTabRequest>,
  onStreamChunk: (charsReceived: number, approxBars: number) => void,
): Promise<{ ok: boolean; status: number; rawText: string; finishReason?: string; errorBody?: string }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    return { ok: false, status: response.status, rawText: '', errorBody };
  }

  const contentType = response.headers.get('content-type') ?? '';
  // Support SSE streaming when readable stream + text/event-stream is returned
  if (response.body && typeof response.body.getReader === 'function' && contentType.includes('text/event-stream')) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';
    let accumulated = '';
    let finishReason: string | undefined;

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });

      const lines = sseBuffer.split(/\r?\n/);
      sseBuffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        try {
          const chunkObj = JSON.parse(dataStr) as GeminiCandidateChunk;
          const extracted = extractTextFromChunkObj(chunkObj);
          if (extracted.finishReason) finishReason = extracted.finishReason;
          if (extracted.text) {
            accumulated += extracted.text;
            const approxBars = (accumulated.match(/"notes"\s*:/g) ?? []).length;
            onStreamChunk(accumulated.length, approxBars);
          }
        } catch {
          // Skip partial SSE frame
        }
      }
    }

    if (sseBuffer.trim().startsWith('data:')) {
      try {
        const chunkObj = JSON.parse(sseBuffer.trim().slice(5).trim()) as GeminiCandidateChunk;
        const extracted = extractTextFromChunkObj(chunkObj);
        if (extracted.finishReason) finishReason = extracted.finishReason;
        if (extracted.text) accumulated += extracted.text;
      } catch {
        // Ignore trailing fragment
      }
    }

    return { ok: true, status: response.status, rawText: accumulated.trim(), finishReason };
  }

  // Non-SSE JSON fallback (standard Response or unit test mocks)
  const bodyText = await response.text();
  try {
    const parsed = JSON.parse(bodyText) as GeminiCandidateChunk | GeminiCandidateChunk[];
    if (Array.isArray(parsed)) {
      let combined = '';
      let finishReason: string | undefined;
      for (const item of parsed) {
        const ex = extractTextFromChunkObj(item);
        combined += ex.text;
        if (ex.finishReason) finishReason = ex.finishReason;
      }
      onStreamChunk(combined.length, (combined.match(/"notes"\s*:/g) ?? []).length);
      return { ok: true, status: response.status, rawText: combined.trim(), finishReason };
    }
    const ex = extractTextFromChunkObj(parsed);
    onStreamChunk(ex.text.length, (ex.text.match(/"notes"\s*:/g) ?? []).length);
    return { ok: true, status: response.status, rawText: ex.text.trim(), finishReason: ex.finishReason };
  } catch {
    return { ok: true, status: response.status, rawText: bodyText.trim() };
  }
}

const MAX_VISION_PAGES = 20;
const MAX_PAGE_PNG_WIDTH = 2048;
const SYSTEMS_PER_CHUNK = 2;
const CONCURRENT_VISION_CHUNKS = 3;

interface VisionImageChunk {
  base64Png: string;
  label: string;
  pageNumber: number;
}

interface ExtractedPdfVisionBundle {
  chunks: VisionImageChunk[];
  page1Title?: string;
  page1Artist?: string;
  page1Tuning?: GuitarTuningConfig;
  totalPages: number;
}

/**
 * Renders each PDF page at crisp 2× DPI, detects every 6-line TAB staff deterministically,
 * slices into zoomed 2-system horizontal strips, and overlays color-coded `1:e..6:E` guides
 * so Gemini Vision reads every string line, duration, tie, and P.M. bracket accurately.
 * Returns `null` when Canvas 2D is unavailable (e.g. headless Node unit tests).
 */
async function renderAnnotatedPdfChunks(file: File): Promise<ExtractedPdfVisionBundle | null> {
  if (typeof document === 'undefined') return null;
  const testCanvas = document.createElement('canvas');
  if (typeof testCanvas.getContext !== 'function' || !testCanvas.getContext('2d')) {
    return null;
  }

  try {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const doc = await pdfjs.getDocument({ data: bytes }).promise;
    const totalPages = Math.min(doc.numPages, MAX_VISION_PAGES);
    const chunks: VisionImageChunk[] = [];
    let page1Title: string | undefined;
    let page1Artist: string | undefined;
    let page1Tuning: GuitarTuningConfig | undefined;

    for (let p = 1; p <= totalPages; p++) {
      const page = await doc.getPage(p);

      // Extract clean printed title/artist/tuning directly from page 1 text metadata if available
      if (p === 1) {
        try {
          const tc = await page.getTextContent();
          const allStrings = tc.items.map((it) => ('str' in it ? it.str.trim() : '')).filter(Boolean);
          page1Tuning = parseTuningLineFromText(allStrings.join(' '));
          const nonEmpty = allStrings.filter(
            (s) =>
              !/^tuning:/i.test(s) &&
              !/^https?:\/\//i.test(s) &&
              !/^\d{1,2}\/\d{1,2}\/\d{2,4}/.test(s) &&
              !/ultimate-guitar/i.test(s) &&
              !/^\d+\/\d+$/.test(s),
          );
          if (nonEmpty[0]) page1Title = nonEmpty[0];
          if (nonEmpty[1]) page1Artist = nonEmpty[1];
        } catch {
          // Non-fatal metadata read
        }
      }

      const baseVp = page.getViewport({ scale: 1.0 });
      const scale = Math.min(2.4, MAX_PAGE_PNG_WIDTH / Math.max(1, baseVp.width));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;

      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const systems = detectTabSystemsInRgba(imgData.data, canvas.width, canvas.height);

      if (systems.length > 0) {
        for (let s = 0; s < systems.length; s += SYSTEMS_PER_CHUNK) {
          const slice = systems.slice(s, s + SYSTEMS_PER_CHUNK);
          const annotated = renderAnnotatedSystemsCanvas(canvas, slice);
          const dataUrl = annotated.toDataURL('image/png');
          const commaIdx = dataUrl.indexOf(',');
          if (commaIdx >= 0) {
            chunks.push({
              base64Png: dataUrl.slice(commaIdx + 1),
              label: `p.${p} sys ${s + 1}–${s + slice.length}`,
              pageNumber: p,
            });
          }
        }
      } else {
        // Fallback: send full page PNG if no horizontal 6-line staff was detected
        const dataUrl = canvas.toDataURL('image/png');
        const commaIdx = dataUrl.indexOf(',');
        if (commaIdx >= 0) {
          chunks.push({
            base64Png: dataUrl.slice(commaIdx + 1),
            label: `p.${p}`,
            pageNumber: p,
          });
        }
      }

      page.cleanup();
    }

    return chunks.length > 0 ? { chunks, page1Title, page1Artist, page1Tuning, totalPages } : null;
  } catch {
    return null;
  }
}

/** Stitches multiple per-page `PdfTabParseResult` chunks into one contiguous, cleanly re-indexed song. */
export function stitchParsedTabPages(pages: readonly PdfTabParseResult[]): PdfTabParseResult {
  let title: string | undefined;
  let artist: string | undefined;
  let bpm: number | undefined;
  let model: string | undefined;
  const stitchedBars: TabBar[] = [];

  for (const page of pages) {
    if (!title && page.title) title = page.title;
    if (!artist && page.artist) artist = page.artist;
    if (!bpm && page.bpm) bpm = page.bpm;
    if (!model && page.model) model = page.model;

    for (const bar of page.bars) {
      const nextIndex = stitchedBars.length;
      stitchedBars.push({
        ...bar,
        index: nextIndex,
        columns: bar.columns.map((col, stepInBar) => ({
          ...col,
          id: `b${nextIndex}-s${stepInBar}`,
          barIndex: nextIndex,
          stepInBar,
        })),
      });
    }
  }

  return {
    title,
    artist,
    bpm,
    ascii: barsToAsciiTab(stitchedBars),
    bars: stitchedBars,
    method: 'gemini-ai',
    model,
  };
}

async function requestGeminiWithFailover(opts: {
  base64Data: string;
  mimeType: 'application/pdf' | 'image/png';
  apiKey: string;
  pageIndex?: number;
  totalPages?: number;
  priorChars: number;
  priorBars: number;
  emit: (
    phase: PdfImportProgress['phase'],
    message: string,
    extra?: Partial<Omit<PdfImportProgress, 'phase' | 'message' | 'logs'>>,
    appendLog?: string,
  ) => void;
}): Promise<{ parsed: PdfTabParseResult; rawChars: number }> {
  const attemptErrors: string[] = [];
  const pageTag =
    opts.pageIndex !== undefined && opts.totalPages !== undefined
      ? `Page ${opts.pageIndex + 1}/${opts.totalPages}`
      : 'PDF';

  for (let i = 0; i < GEMINI_FALLBACK_MODELS.length; i++) {
    const model = GEMINI_FALLBACK_MODELS[i]!;
    const nextModel = GEMINI_FALLBACK_MODELS[i + 1];

    opts.emit(
      'connecting',
      i === 0 ? `${pageTag} · Sending to ${model}…` : `${pageTag} · Retrying with ${model}…`,
      { model, charsReceived: opts.priorChars, barsDetected: opts.priorBars },
      i === 0 ? `${pageTag}: requesting ${model}…` : `${pageTag}: trying fallback ${model}…`,
    );

    let lastStreamEmit = 0;
    const onStreamChunk = (charsReceived: number, barsDetected: number) => {
      const now = Date.now();
      if (now - lastStreamEmit < 120 && charsReceived > 100) return;
      lastStreamEmit = now;
      opts.emit('streaming', `${pageTag} · Receiving bars from ${model}…`, {
        model,
        charsReceived: opts.priorChars + charsReceived,
        barsDetected: opts.priorBars + barsDetected,
      });
    };

    const reqOpts = {
      model,
      mimeType: opts.mimeType,
      pageIndex: opts.pageIndex,
      totalPages: opts.totalPages,
    };

    let res = await streamGeminiPdf(
      model,
      opts.apiKey,
      buildGeminiTabRequest(opts.base64Data, { ...reqOpts, minimal: false }),
      onStreamChunk,
    );

    if (!res.ok && res.status === 400) {
      opts.emit(
        'connecting',
        `${pageTag} · Retrying ${model} in standard JSON mode…`,
        { model },
        `${pageTag}: ${model} rejected schema (400) — retrying standard JSON`,
      );
      res = await streamGeminiPdf(
        model,
        opts.apiKey,
        buildGeminiTabRequest(opts.base64Data, { ...reqOpts, minimal: true }),
        onStreamChunk,
      );
    }

    if (!res.ok) {
      const detail = formatApiErrorDetail(res.status, res.errorBody ?? '');
      attemptErrors.push(`${model} (${res.status}): ${detail}`);

      if (res.status === 401 || res.status === 403) {
        throw new Error(`Gemini API key error (${res.status}): ${detail}`);
      }

      if (isRetryableGeminiStatus(res.status) && nextModel) {
        opts.emit(
          'fallback',
          `${pageTag} · ${model} unavailable (${res.status}) — switching to ${nextModel}…`,
          { model: nextModel },
          `${pageTag}: ${model} returned ${res.status} — failing over to ${nextModel}`,
        );
        continue;
      }

      if (!nextModel) break;
      continue;
    }

    if (!res.rawText) {
      attemptErrors.push(`${model}: empty response (${res.finishReason ?? 'unknown'})`);
      continue;
    }

    opts.emit('parsing', `${pageTag} · Verifying bars from ${model}…`, {
      model,
      charsReceived: opts.priorChars + res.rawText.length,
    });

    try {
      const parsed = parseGeminiTabResponse(res.rawText, model);
      return { parsed, rawChars: res.rawText.length };
    } catch (parseErr) {
      attemptErrors.push(parseErr instanceof Error ? parseErr.message : String(parseErr));
      if (nextModel) {
        opts.emit(
          'fallback',
          `${pageTag} · ${model} output unreadable — retrying with ${nextModel}…`,
          { model: nextModel },
          `${pageTag}: ${model} returned unparseable bars — switching to ${nextModel}`,
        );
        continue;
      }
      throw parseErr;
    }
  }

  throw new Error(`${pageTag} failed (${attemptErrors.join(' | ')})`);
}

/**
 * Uses Gemini 4 Hydrogen with high-DPI page-by-page Vision OMR (and inline PDF fallback),
 * live SSE streaming progress, and automatic failover across
 * (`gemini-4-neon`, `gemini-4-carbon`, `gemini-3.8-flash`, `gemini-4-argon`).
 */
async function parseWithGeminiPdf(
  file: File,
  apiKey: string,
  onProgress?: (progress: PdfImportProgress) => void,
): Promise<PdfTabParseResult> {
  if (file.size > MAX_INLINE_PDF_BYTES) {
    throw new Error(
      `PDF is ${(file.size / (1024 * 1024)).toFixed(1)} MB, which exceeds the 18 MB inline Gemini upload limit. Try a smaller PDF or split the pages.`,
    );
  }

  const logs: string[] = [];
  const emit = (
    phase: PdfImportProgress['phase'],
    message: string,
    extra?: Partial<Omit<PdfImportProgress, 'phase' | 'message' | 'logs'>>,
    appendLog?: string,
  ) => {
    if (appendLog) logs.push(appendLog);
    onProgress?.({ phase, message, logs: [...logs], ...extra });
  };

  emit('encoding', 'Rendering high-DPI staff strips & string guides…', undefined, `Preparing ${file.name} (${(file.size / 1024).toFixed(0)} KB)`);
  const bundle = await renderAnnotatedPdfChunks(file);

  try {
    if (bundle && bundle.chunks.length > 0) {
      emit(
        'encoding',
        `Prepared ${bundle.chunks.length} color-guided system strips across ${bundle.totalPages} pages…`,
        undefined,
        `Detected & color-annotated ${bundle.chunks.length} system strips (${bundle.totalPages} pages) for exact string/rhythm OMR`,
      );

      const chunkResults: PdfTabParseResult[] = new Array(bundle.chunks.length);
      let totalChars = 0;
      let totalBars = 0;
      let completedCount = 0;

      // Process up to CONCURRENT_VISION_CHUNKS strips in parallel while preserving exact bar order
      for (let start = 0; start < bundle.chunks.length; start += CONCURRENT_VISION_CHUNKS) {
        const batch = bundle.chunks.slice(start, start + CONCURRENT_VISION_CHUNKS);
        await Promise.all(
          batch.map(async (chunk, offset) => {
            const c = start + offset;
            const { parsed, rawChars } = await requestGeminiWithFailover({
              base64Data: chunk.base64Png,
              mimeType: 'image/png',
              apiKey,
              pageIndex: c,
              totalPages: bundle.chunks.length,
              priorChars: totalChars,
              priorBars: totalBars,
              emit,
            });
            chunkResults[c] = parsed;
            totalChars += rawChars;
            totalBars += parsed.bars.length;
            completedCount += 1;
            emit(
              'parsing',
              `Completed ${completedCount}/${bundle.chunks.length} strips (${chunk.label} · ${totalBars} bars)…`,
              { model: parsed.model, charsReceived: totalChars, barsDetected: totalBars },
              `Strip ${c + 1}/${bundle.chunks.length} (${chunk.label}): ${parsed.bars.length} bars by ${parsed.model ?? GEMINI_TAB_MODEL}`,
            );
          }),
        );
      }

      const stitched = stitchParsedTabPages(chunkResults);
      const tunedBars = bundle.page1Tuning
        ? recomputeBarsMidiForTuning(stitched.bars, bundle.page1Tuning)
        : stitched.bars;
      const finalResult: PdfTabParseResult = {
        ...stitched,
        bars: tunedBars,
        ascii: bundle.page1Tuning ? barsToAsciiTab(tunedBars) : stitched.ascii,
        title: stitched.title ?? bundle.page1Title,
        artist: stitched.artist ?? bundle.page1Artist,
        tuning: bundle.page1Tuning,
      };
      emit(
        'done',
        `Imported ${finalResult.bars.length} bars across ${bundle.totalPages} pages`,
        { model: finalResult.model, charsReceived: totalChars, barsDetected: finalResult.bars.length },
        `Success: ${finalResult.bars.length} bars stitched cleanly across ${bundle.chunks.length} annotated strips`,
      );
      return finalResult;
    }

    // Fallback path (headless/non-canvas environments): send full PDF inline
    const base64 = arrayBufferToBase64(await file.arrayBuffer());
    const { parsed, rawChars } = await requestGeminiWithFailover({
      base64Data: base64,
      mimeType: 'application/pdf',
      apiKey,
      priorChars: 0,
      priorBars: 0,
      emit,
    });
    emit(
      'done',
      `Imported ${parsed.bars.length} bars from ${parsed.model ?? GEMINI_TAB_MODEL}`,
      { model: parsed.model, charsReceived: rawChars, barsDetected: parsed.bars.length },
      `Success: ${parsed.bars.length} bars transcribed by ${parsed.model ?? GEMINI_TAB_MODEL}`,
    );
    return parsed;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Gemini API key error')) {
      throw err;
    }
    try {
      emit('fallback', 'All Gemini endpoints busy — checking PDF for local ASCII text…', undefined, 'Trying offline PDF text fallback');
      return await parseLocallyFromPdfText(file, onProgress, logs);
    } catch {
      throw new Error(
        `PDF tab import could not complete (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
  }
}

/** Extracts text-based ASCII tabs directly from a PDF offline using pdfjs-dist. */
async function parseLocallyFromPdfText(
  file: File,
  onProgress?: (progress: PdfImportProgress) => void,
  priorLogs: string[] = [],
): Promise<PdfTabParseResult> {
  const logs = [...priorLogs, 'Reading PDF text locally…'];
  onProgress?.({ phase: 'parsing', message: 'Extracting text from PDF locally…', logs: [...logs] });

  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const allLines: string[] = [];

  for (let p = 1; p <= Math.min(doc.numPages, 25); p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rowMap = new Map<number, Array<{ x: number; str: string }>>();

    for (const item of content.items) {
      if (!('str' in item) || !item.str) continue;
      const transform = item.transform as number[];
      const x = transform[4] ?? 0;
      const y = Math.round((transform[5] ?? 0) / 4) * 4;
      const row = rowMap.get(y) ?? [];
      row.push({ x, str: item.str });
      rowMap.set(y, row);
    }

    const sortedYs = Array.from(rowMap.keys()).sort((a, b) => b - a);
    for (const y of sortedYs) {
      const items = (rowMap.get(y) ?? []).sort((a, b) => a.x - b.x);
      allLines.push(items.map((it) => it.str).join(''));
    }
  }

  const extracted = allLines.join('\n');
  const bars = parseAsciiTabToBars(extracted);
  if (bars.length === 0) {
    throw new Error(
      'This PDF uses graphical staves/notation rather than selectable ASCII text. Paste your Gemini API key above to transcribe visual/scanned guitar tab PDFs.',
    );
  }

  onProgress?.({
    phase: 'done',
    message: `Imported ${bars.length} bars from local PDF text`,
    barsDetected: bars.length,
    logs: [...logs, `Success: extracted ${bars.length} bars offline`],
  });

  return {
    title: file.name.replace(/\.pdf$/i, ''),
    bpm: extractBpmFromRawText(extracted),
    ascii: extracted,
    bars,
    method: 'local-pdf-text',
  };
}

/**
 * Hybrid PDF tab importer:
 *   1. Tier 1 (Native Vector PDF — Guitar Pro / MuseScore / LilyPond / guitarist.tools, >99% F1, <200 ms)
 *   2. Tier 2 (Gemini Vision — primary path for Ultimate Guitar & raster/scanned PDFs with full articulations & sections)
 *   3. Offline ASCII PDF text fallback when no Gemini API key is configured
 */
export async function importTabPdf(
  file: File,
  geminiApiKey?: string,
  onProgress?: (progress: PdfImportProgress) => void,
): Promise<PdfTabParseResult> {
  const logs: string[] = [];
  const fallbackTitle = file.name.replace(/\.pdf$/i, '');

  // Step 1: Always check fast, exact Tier 1 Vector PDF extraction first (zero API cost, >99% accuracy)
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const vectorLocal = await parsePdfTabLocally(
      bytes,
      fallbackTitle,
      (_stage, detail, barsDetected) => {
        logs.push(detail);
        onProgress?.({
          phase: _stage === 'done' ? 'done' : 'parsing',
          message: detail,
          barsDetected,
          logs: [...logs],
        });
      },
      { vectorOnly: true },
    );

    if (vectorLocal && vectorLocal.bars.length > 0) {
      return {
        title: vectorLocal.title,
        artist: vectorLocal.artist,
        bpm: vectorLocal.bpm,
        tuning: vectorLocal.tuning,
        ascii: vectorLocal.ascii,
        bars: vectorLocal.bars,
        method: vectorLocal.method,
        meanConfidence: vectorLocal.meanConfidence,
        lowConfidenceCount: vectorLocal.lowConfidenceCount,
      };
    }
  } catch (err) {
    logs.push(`Vector PDF check note: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Step 2: Raster / Ultimate Guitar / Scanned PDFs -> route directly to Gemini Vision
  const key = geminiApiKey?.trim();
  if (key) {
    logs.push(`Routing raster/image PDF directly to Gemini Vision (${GEMINI_TAB_MODEL})…`);
    onProgress?.({
      phase: 'encoding',
      model: GEMINI_TAB_MODEL,
      message: `Transcribing visual tab PDF with ${GEMINI_TAB_MODEL}…`,
      logs: [...logs],
    });
    return parseWithGeminiPdf(file, key, onProgress);
  }

  // Step 3: No Gemini API key configured -> try selectable ASCII text, otherwise ask for Gemini key
  return parseLocallyFromPdfText(file, onProgress, logs);
}
