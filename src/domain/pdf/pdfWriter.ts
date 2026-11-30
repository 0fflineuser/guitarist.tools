export const PDF_PAGE_WIDTH = 612; // US Letter 8.5 in × 72 pt
export const PDF_PAGE_HEIGHT = 792; // US Letter 11 in × 72 pt

export type PdfFontId = 'F1' | 'F2' | 'F3' | 'F4' | 'F5';
export type PdfColor = readonly [number, number, number];

export interface PdfLinkAnnotation {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly url: string;
}

export interface PdfDocumentMetadata {
  readonly title: string;
  readonly author?: string;
  readonly creator: string;
  readonly producer: string;
}

interface PdfFontSpec {
  readonly id: PdfFontId;
  readonly baseFont: string;
}

const FONT_SPECS: readonly PdfFontSpec[] = [
  { id: 'F1', baseFont: 'Helvetica' },
  { id: 'F2', baseFont: 'Helvetica-Bold' },
  { id: 'F3', baseFont: 'Helvetica-Oblique' },
  { id: 'F4', baseFont: 'Courier-Bold' },
  { id: 'F5', baseFont: 'Times-Bold' },
];

const WIN_ANSI_EXTRAS: Readonly<Record<number, number>> = {
  0x2013: 0x96, // en-dash
  0x2014: 0x97, // em-dash
  0x2018: 0x91, // left single quote
  0x2019: 0x92, // right single quote
  0x201c: 0x93, // left double quote
  0x201d: 0x94, // right double quote
  0x2022: 0x95, // bullet
  0x2026: 0x85, // ellipsis
  0x2122: 0x99, // trademark
  0x00b7: 0xb7, // middle dot
  0x00d7: 0xd7, // multiplication sign
};

const UNICODE_ASCII_FALLBACKS: Readonly<Record<string, string>> = {
  '→': '->',
  '←': '<-',
  '↔': '<->',
  '♯': '#',
  '♭': 'b',
  '♩': 'q',
  '⌒': '~',
  '↗': '',
};

const NARROW_CHARS = new Set(['i', 'l', 'I', '.', ',', ':', ';', '!', '|', "'", 'j', 't', 'f', 'r', '(', ')', '/', '\\', ' ']);
const WIDE_CHARS = new Set(['m', 'w', 'M', 'W', 'G', 'O', 'Q', 'D', 'H', 'N', 'U', '—', '%', '@']);

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

function formatRgb(color: PdfColor): string {
  return `${fmt(color[0])} ${fmt(color[1])} ${fmt(color[2])}`;
}

/** Encodes arbitrary Unicode text into a safe WinAnsi PDF literal string (`(...)`). */
export function encodePdfString(text: string): string {
  let out = '(';
  for (const ch of text) {
    const fallback = UNICODE_ASCII_FALLBACKS[ch];
    if (fallback !== undefined) {
      out += escapeAsciiChunk(fallback);
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code === 0x28 || code === 0x29 || code === 0x5c) {
      out += `\\${ch}`;
    } else if (code >= 0x20 && code <= 0x7e) {
      out += ch;
    } else if (code >= 0xa0 && code <= 0xff) {
      out += `\\${code.toString(8).padStart(3, '0')}`;
    } else if (WIN_ANSI_EXTRAS[code] !== undefined) {
      out += `\\${WIN_ANSI_EXTRAS[code]!.toString(8).padStart(3, '0')}`;
    } else if (code === 0x09) {
      out += '  ';
    } else {
      out += '?';
    }
  }
  return `${out})`;
}

function escapeAsciiChunk(chunk: string): string {
  return chunk.replace(/([()\\])/g, '\\$1');
}

/** Estimates rendered width in PDF points for a standard Type 1 font. */
export function measurePdfTextWidth(text: string, font: PdfFontId, size: number): number {
  if (!text) return 0;
  if (font === 'F4') return text.length * size * 0.6;
  const boldBoost = font === 'F2' || font === 'F5' ? 1.05 : 1.0;
  let units = 0;
  for (const ch of text) {
    if (NARROW_CHARS.has(ch)) units += 0.31;
    else if (WIDE_CHARS.has(ch)) units += 0.78;
    else if (ch >= 'A' && ch <= 'Z') units += 0.66;
    else if (ch >= '0' && ch <= '9') units += 0.56;
    else units += 0.52;
  }
  return units * size * boldBoost;
}

/** Wraps prose into lines fitting `maxWidth` points using word boundaries. */
export function wrapPdfText(text: string, font: PdfFontId, size: number, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0]!;
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (measurePdfTextWidth(candidate, font, size) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i]!;
    }
  }
  lines.push(current);
  return lines;
}

/**
 * Top-down 2D vector drawing canvas for a single PDF page.
 * Converts top-left coordinates `(x, y)` into PDF bottom-up coordinates automatically.
 */
export class PdfPageCanvas {
  private readonly ops: string[] = [];
  private readonly links: PdfLinkAnnotation[] = [];

  private toPdfY(y: number): number {
    return PDF_PAGE_HEIGHT - y;
  }

  /** Draws text positioned at baseline `y` with optional alignment and RGB color (`0..1`). */
  drawText(
    text: string,
    x: number,
    y: number,
    opts: { font: PdfFontId; size: number; color?: PdfColor; align?: 'left' | 'center' | 'right' },
  ): void {
    if (!text) return;
    const width = opts.align && opts.align !== 'left' ? measurePdfTextWidth(text, opts.font, opts.size) : 0;
    const drawX =
      opts.align === 'center' ? x - width / 2 : opts.align === 'right' ? x - width : x;
    const color = opts.color ?? [0.08, 0.08, 0.1];
    this.ops.push(
      `BT /${opts.font} ${fmt(opts.size)} Tf ${formatRgb(color)} rg 1 0 0 1 ${fmt(drawX)} ${fmt(this.toPdfY(y))} Tm ${encodePdfString(text)} Tj ET`,
    );
  }

  /** Draws a straight stroked vector line with optional dash pattern. */
  drawLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    opts: { width: number; color?: PdfColor; dash?: readonly [number, number] },
  ): void {
    const color = opts.color ?? [0.1, 0.1, 0.12];
    const dashCmd = opts.dash ? `[${fmt(opts.dash[0])} ${fmt(opts.dash[1])}] 0 d ` : '';
    this.ops.push(
      `q ${fmt(opts.width)} w ${dashCmd}${formatRgb(color)} RG ${fmt(x1)} ${fmt(this.toPdfY(y1))} m ${fmt(x2)} ${fmt(this.toPdfY(y2))} l S Q`,
    );
  }

  /** Draws a filled and/or stroked rectangle using top-left `(x, y)` coordinates. */
  drawRect(
    x: number,
    y: number,
    width: number,
    height: number,
    opts: { fill?: PdfColor; stroke?: PdfColor; lineWidth?: number },
  ): void {
    const pdfY = this.toPdfY(y + height);
    const cmds: string[] = ['q'];
    if (opts.fill) cmds.push(`${formatRgb(opts.fill)} rg`);
    if (opts.stroke) {
      cmds.push(`${fmt(opts.lineWidth ?? 0.6)} w ${formatRgb(opts.stroke)} RG`);
    }
    const paintOp = opts.fill && opts.stroke ? 'B' : opts.fill ? 'f' : 'S';
    cmds.push(`${fmt(x)} ${fmt(pdfY)} ${fmt(width)} ${fmt(height)} re ${paintOp} Q`);
    this.ops.push(cmds.join(' '));
  }

  /** Draws a smooth quadratic Bézier curve (converted to exact PDF cubic Bézier). */
  drawQuadCurve(
    x1: number,
    y1: number,
    cx: number,
    cy: number,
    x2: number,
    y2: number,
    opts: { width: number; color?: PdfColor },
  ): void {
    const c1x = x1 + (2 / 3) * (cx - x1);
    const c1y = y1 + (2 / 3) * (cy - y1);
    const c2x = x2 + (2 / 3) * (cx - x2);
    const c2y = y2 + (2 / 3) * (cy - y2);
    const color = opts.color ?? [0.12, 0.12, 0.15];
    this.ops.push(
      `q 1 J ${fmt(opts.width)} w ${formatRgb(color)} RG ${fmt(x1)} ${fmt(this.toPdfY(y1))} m ${fmt(c1x)} ${fmt(this.toPdfY(c1y))} ${fmt(c2x)} ${fmt(this.toPdfY(c2y))} ${fmt(x2)} ${fmt(this.toPdfY(y2))} c S Q`,
    );
  }

  /** Draws a multi-segment polyline (used for vibrato waves and arrowheads). */
  drawPolyline(points: readonly (readonly [number, number])[], opts: { width: number; color?: PdfColor }): void {
    if (points.length < 2) return;
    const color = opts.color ?? [0.12, 0.12, 0.15];
    const [first, ...rest] = points;
    const path = [
      `${fmt(first![0])} ${fmt(this.toPdfY(first![1]))} m`,
      ...rest.map(([px, py]) => `${fmt(px)} ${fmt(this.toPdfY(py))} l`),
    ].join(' ');
    this.ops.push(`q 1 J 1 j ${fmt(opts.width)} w ${formatRgb(color)} RG ${path} S Q`);
  }

  /** Draws a crisp engraved quarter-note glyph (`♩`) with tilted oval notehead and stem. */
  drawQuarterNoteGlyph(x: number, baselineY: number, scale = 1, color: PdfColor = [0.08, 0.08, 0.1]): void {
    const rx = 2.5 * scale;
    const ry = 1.75 * scale;
    const cx = x + rx;
    const cy = this.toPdfY(baselineY - 1.8 * scale);
    const k = 0.55228475;
    const cos = 0.92;
    const sin = 0.39;
    const stemX = cx + rx * 0.85;
    const stemBottom = cy + 0.4 * scale;
    const stemTop = cy + 9.2 * scale;
    this.ops.push(
      [
        'q',
        `${formatRgb(color)} rg ${formatRgb(color)} RG`,
        `q ${fmt(cos)} ${fmt(sin)} ${fmt(-sin)} ${fmt(cos)} ${fmt(cx)} ${fmt(cy)} cm`,
        `${fmt(rx)} 0 m`,
        `${fmt(rx)} ${fmt(ry * k)} ${fmt(rx * k)} ${fmt(ry)} 0 ${fmt(ry)} c`,
        `${fmt(-rx * k)} ${fmt(ry)} ${fmt(-rx)} ${fmt(ry * k)} ${fmt(-rx)} 0 c`,
        `${fmt(-rx)} ${fmt(-ry * k)} ${fmt(-rx * k)} ${fmt(-ry)} 0 ${fmt(-ry)} c`,
        `${fmt(rx * k)} ${fmt(-ry)} ${fmt(rx)} ${fmt(-ry * k)} ${fmt(rx)} 0 c f Q`,
        `${fmt(0.85 * scale)} w ${fmt(stemX)} ${fmt(stemBottom)} m ${fmt(stemX)} ${fmt(stemTop)} l S`,
        'Q',
      ].join(' '),
    );
  }

  /** Registers a clickable external URI link rectangle on this page. */
  addLinkAnnotation(x: number, y: number, width: number, height: number, url: string): void {
    this.links.push({ x, y, width, height, url });
  }

  /** Returns the raw PDF content stream for this page. */
  toContentStream(): string {
    return this.ops.join('\n');
  }

  /** Returns immutable link annotations registered on this page. */
  getLinks(): readonly PdfLinkAnnotation[] {
    return this.links;
  }
}

function formatPdfDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

function stringToLatin1Bytes(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

/** Serializes an ordered list of `PdfPageCanvas` pages into a valid PDF 1.4 binary `Uint8Array`. */
export function serializePdfDocument(
  pages: readonly PdfPageCanvas[],
  metadata: PdfDocumentMetadata,
): Uint8Array {
  const objects: string[] = [];
  const addObject = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  // Reserve 1 = Catalog, 2 = Pages
  const catalogId = addObject('');
  const pagesId = addObject('');

  const fontEntries = FONT_SPECS.map((spec) => {
    const objId = addObject(
      `<< /Type /Font /Subtype /Type1 /BaseFont /${spec.baseFont} /Encoding /WinAnsiEncoding >>`,
    );
    return `/${spec.id} ${objId} 0 R`;
  }).join(' ');

  const infoParts = [
    `/Title ${encodePdfString(metadata.title)}`,
    metadata.author ? `/Author ${encodePdfString(metadata.author)}` : '',
    `/Creator ${encodePdfString(metadata.creator)}`,
    `/Producer ${encodePdfString(metadata.producer)}`,
    `/CreationDate ${encodePdfString(formatPdfDate(new Date()))}`,
  ].filter(Boolean);
  const infoId = addObject(`<< ${infoParts.join(' ')} >>`);

  const pageIds: number[] = [];
  for (const page of pages) {
    const stream = page.toContentStream();
    const contentId = addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const annotIds = page.getLinks().map((link) => {
      const x1 = fmt(link.x);
      const y1 = fmt(PDF_PAGE_HEIGHT - (link.y + link.height));
      const x2 = fmt(link.x + link.width);
      const y2 = fmt(PDF_PAGE_HEIGHT - link.y);
      return addObject(
        `<< /Type /Annot /Subtype /Link /Rect [${x1} ${y1} ${x2} ${y2}] /Border [0 0 0] /A << /Type /Action /S /URI /URI ${encodePdfString(link.url)} >> >>`,
      );
    });
    const annotsEntry =
      annotIds.length > 0 ? ` /Annots [${annotIds.map((id) => `${id} 0 R`).join(' ')}]` : '';
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PDF_PAGE_WIDTH} ${PDF_PAGE_HEIGHT}] /Resources << /Font << ${fontEntries} >> >> /Contents ${contentId} 0 R${annotsEntry} >>`,
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  return assemblePdfBytes(objects, catalogId, infoId);
}

function assemblePdfBytes(objects: readonly string[], catalogId: number, infoId: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteOffset = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    byteOffset += bytes.length;
  };

  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  for (let i = 0; i < objects.length; i++) {
    offsets.push(byteOffset);
    pushBytes(stringToLatin1Bytes(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`));
  }

  const xrefOffset = byteOffset;
  const xrefLines = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.slice(1).map((off) => `${String(off).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>`,
    'startxref',
    String(xrefOffset),
    '%%EOF\n',
  ];
  pushBytes(stringToLatin1Bytes(xrefLines.join('\n')));

  const result = new Uint8Array(byteOffset);
  let cursor = 0;
  for (const chunk of chunks) {
    result.set(chunk, cursor);
    cursor += chunk.length;
  }
  return result;
}
