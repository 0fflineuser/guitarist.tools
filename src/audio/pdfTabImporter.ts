import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  barsToAsciiTab,
  parseAsciiTabToBars,
  structuredBarsToTabBars,
  type StructuredBarInput,
  type TabBar,
} from '../domain/tabModel';

/** Primary Gemini model ID for multimodal PDF tab transcription. */
export const GEMINI_TAB_MODEL = 'gemini-4-hydrogen';

/** Ordered fallback models tried automatically when the primary model returns 503/429/5xx. */
export const GEMINI_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-4-argon',
  'gemini-4-neon',
  'gemini-3.8-flash',
] as const;

export const DEFAULT_FALLBACK_BPM = 120;
const MIN_BPM = 40;
const MAX_BPM = 260;
const MAX_INLINE_PDF_BYTES = 18 * 1024 * 1024;
const GEMINI_MAX_OUTPUT_TOKENS = 65536;

export interface PdfTabParseResult {
  title?: string;
  artist?: string;
  bpm?: number;
  ascii: string;
  bars: TabBar[];
  method: 'gemini-ai' | 'local-pdf-text';
  model?: string;
}

const GEMINI_PROMPT = `You are an expert guitar tablature optical recognition (OMR) and transcription engine.
Read every measure of this 6-string guitar TAB PDF and return a compact JSON object.
Visual TAB reading rules:
1. The 6 horizontal TAB staff lines are numbered 1 (top line = high e) down to 6 (bottom line = low E).
   - Line 1 = high e, Line 2 = B, Line 3 = G, Line 4 = D, Line 5 = A, Line 6 = low E.
2. Read the printed song "title", "artist", and initial tempo "bpm" (e.g. "♩ = 140" -> 140) from page 1.
3. For each measure (bar) in order, output an object in "bars":
   - "steps": 8 for eighth-note bars or 16 for sixteenth-note bars.
   - "notes": array of played notes { "s": string 1..6, "f": fret 0..24, "t": step index 0..(steps-1), "k"?: "h"|"p"|"b"|"s"|"v"|"pm" }.
4. Notes stacked vertically (power chords / chords) MUST share the exact same step "t".
5. Mark palm-muted notes ("P.M.") with "k": "pm", hammer-ons "h", pull-offs "p", bends "b", slides "s".
6. Skip completely empty/rest-only measures. Be concise and accurate across all pages.`;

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
      description: 'Ordered list of playable guitar tab measures.',
      items: {
        type: 'OBJECT',
        properties: {
          steps: { type: 'INTEGER', description: '8 or 16 steps in this bar.' },
          notes: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                s: { type: 'INTEGER', description: 'String 1 (top/high e) to 6 (bottom/low E).' },
                f: { type: 'INTEGER', description: 'Fret number 0..24.' },
                t: { type: 'INTEGER', description: '0-based step index inside the bar.' },
                k: { type: 'STRING', description: 'Optional technique: h, p, b, s, v, pm.' },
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
      return { error: `Base BPM must be a whole number between ${MIN_BPM} and ${MAX_BPM}, or left blank to auto-detect.` };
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

/** Builds a Gemini generateContent payload tailored to Gemini 4 or Gemini 3.x models. */
export function buildGeminiTabRequest(
  base64Pdf: string,
  opts: { model?: string; minimal?: boolean } = {},
) {
  const model = opts.model ?? GEMINI_TAB_MODEL;
  const isGemini4 = model.startsWith('gemini-4');

  const generationConfig: Record<string, unknown> = {
    responseMimeType: 'application/json',
    maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
  };

  if (!opts.minimal) {
    generationConfig.responseSchema = GEMINI_RESPONSE_SCHEMA;
    if (isGemini4) {
      generationConfig.thinkingConfig = { thinkingLevel: 'low' };
    }
  }

  return {
    contents: [
      {
        role: 'user',
        parts: [
          { text: GEMINI_PROMPT },
          { inlineData: { mimeType: 'application/pdf', data: base64Pdf } },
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

    // 1. Preferred path: Structured JSON bars array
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

    // 2. Fallback path: ASCII string field inside JSON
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

  // 3. Truncated-JSON recovery path (both structured `bars` and escaped `"ascii"`)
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
  throw new Error(
    `${model} responded, but no playable guitar bars were recognized. Preview: "${preview}"`,
  );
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

async function postGeminiPdf(
  url: string,
  payload: ReturnType<typeof buildGeminiTabRequest>,
): Promise<{ ok: boolean; status: number; bodyText: string }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const bodyText = await response.text();
  return { ok: response.ok, status: response.status, bodyText };
}

/**
 * Uses Gemini 4 Hydrogen with automatic failover across high-capability fallback models
 * (`gemini-4-argon`, `gemini-4-neon`, `gemini-3.8-flash`) whenever a model returns
 * 503 UNAVAILABLE / 429 / 5xx under high demand.
 */
async function parseWithGeminiPdf(
  file: File,
  apiKey: string,
  onStatus?: (msg: string) => void,
): Promise<PdfTabParseResult> {
  if (file.size > MAX_INLINE_PDF_BYTES) {
    throw new Error(
      `PDF is ${(file.size / (1024 * 1024)).toFixed(1)} MB, which exceeds the 18 MB inline Gemini upload limit. Try a smaller PDF or split the pages.`,
    );
  }

  onStatus?.('Encoding PDF for Gemini…');
  const base64 = arrayBufferToBase64(await file.arrayBuffer());
  const attemptErrors: string[] = [];

  for (let i = 0; i < GEMINI_FALLBACK_MODELS.length; i++) {
    const model = GEMINI_FALLBACK_MODELS[i]!;
    const nextModel = GEMINI_FALLBACK_MODELS[i + 1];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    onStatus?.(
      i === 0
        ? `Transcribing tab with ${model}…`
        : `Retrying transcription with fallback ${model}…`,
    );

    let res = await postGeminiPdf(url, buildGeminiTabRequest(base64, { model, minimal: false }));

    if (!res.ok && res.status === 400) {
      res = await postGeminiPdf(url, buildGeminiTabRequest(base64, { model, minimal: true }));
    }

    if (!res.ok) {
      const detail = formatApiErrorDetail(res.status, res.bodyText);
      attemptErrors.push(`${model} (${res.status}): ${detail}`);

      if (res.status === 401 || res.status === 403) {
        throw new Error(`Gemini API key error (${res.status}): ${detail}`);
      }

      if (isRetryableGeminiStatus(res.status) && nextModel) {
        onStatus?.(`${model} unavailable (${res.status}) — switching to ${nextModel}…`);
        continue;
      }

      if (!nextModel) break;
      continue;
    }

    onStatus?.(`Parsing bars & tempo from ${model}…`);
    const json = JSON.parse(res.bodyText) as {
      candidates?: Array<{
        finishReason?: string;
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      }>;
    };
    const candidate = json.candidates?.[0];
    const textParts = (candidate?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text ?? '');
    const rawText = textParts.join('\n').trim();

    if (!rawText) {
      attemptErrors.push(`${model}: empty response (${candidate?.finishReason ?? 'unknown'})`);
      continue;
    }

    try {
      return parseGeminiTabResponse(rawText, model);
    } catch (parseErr) {
      attemptErrors.push(parseErr instanceof Error ? parseErr.message : String(parseErr));
      if (nextModel) {
        onStatus?.(`${model} output unreadable — retrying with ${nextModel}…`);
        continue;
      }
      throw parseErr;
    }
  }

  try {
    onStatus?.('Gemini endpoints busy — checking PDF for selectable ASCII text…');
    return await parseLocallyFromPdfText(file, onStatus);
  } catch {
    throw new Error(
      `PDF tab import could not complete (${attemptErrors.join(' | ')}).`,
    );
  }
}

/** Extracts text-based ASCII tabs directly from a PDF offline using pdfjs-dist. */
async function parseLocallyFromPdfText(
  file: File,
  onStatus?: (msg: string) => void,
): Promise<PdfTabParseResult> {
  onStatus?.('Extracting text from PDF locally…');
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

  return {
    title: file.name.replace(/\.pdf$/i, ''),
    bpm: extractBpmFromRawText(extracted),
    ascii: extracted,
    bars,
    method: 'local-pdf-text',
  };
}

/**
 * Parses a guitar tab PDF using Gemini 4 Hydrogen (with automatic 503/429 model fallback)
 * when an API key is provided, or offline local PDF text extraction when no key is set.
 */
export async function importTabPdf(
  file: File,
  geminiApiKey?: string,
  onStatus?: (msg: string) => void,
): Promise<PdfTabParseResult> {
  const key = geminiApiKey?.trim();
  if (key) {
    return parseWithGeminiPdf(file, key, onStatus);
  }
  return parseLocallyFromPdfText(file, onStatus);
}
