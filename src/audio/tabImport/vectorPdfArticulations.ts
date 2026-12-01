/**
 * Pure geometry & articulation helpers for Tier 1 Vector PDF tab extraction.
 * Extracts x-bounded P.M. spans, bends, hammer-ons/pull-offs, diagonal slides,
 * SMuFL vibrato markings, section headers, and collision-free monotonic step slots.
 */

export interface PositionedToken {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface VectorLine {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface ParsedFretHit {
  readonly fret: number;
  readonly tied: boolean;
  readonly harmonic: boolean;
}

export interface RawVectorNote {
  readonly s: number;
  readonly f: number;
  readonly x: number;
  readonly y: number;
  readonly tied: boolean;
  technique?: 'h' | 'p' | 'b' | 's' | 'v' | 'pm';
}

export interface BarVectorArticulations {
  readonly section?: string;
  readonly barBpm?: number;
  readonly pmRanges: ReadonlyArray<readonly [number, number]>;
  readonly bendXs: readonly number[];
  readonly hpMarks: ReadonlyArray<{ readonly x: number; readonly kind: 'h' | 'p' }>;
  readonly vibRanges: ReadonlyArray<readonly [number, number]>;
  readonly slideLines: ReadonlyArray<{ readonly x0: number; readonly x1: number; readonly ym: number }>;
}

const SINGLE_FRET_RE = /^(\()?(<)?(\d{1,2})(>)?(\))?$/;
const BEND_LABEL_RE = /^(?:full|1\/2|1\/4|3\/4|1\s*1\/2|1½|½|¼|¾)$/i;
const SMUF_VIBRATO_RE = /[\uEAAA-\uEAAF\uE040-\uE049~]|^vib\.?$/i;
const IGNORE_SECTION_RE = /^(?:full|1\/2|1\/4|3\/4|h|p|s|v|tab|n\.?c\.?|let\s*ring|a\.?h\.?|n\.?h\.?|p\.?h\.?|vib\.?|harm\.?|simile|sim\.?|fine|8va|8vb|1\.|2\.|3\.|4\.|\d+)$/i;

/** Parses a single fret token (`7`, `(7)`, `<12>`, `(<19>)`) cleanly. */
export function parseSingleFretToken(raw: string): ParsedFretHit | null {
  const m = SINGLE_FRET_RE.exec(raw.trim());
  if (!m) return null;
  const fret = Number(m[3]);
  if (!Number.isFinite(fret) || fret < 0 || fret > 24) return null;
  const tied = Boolean(m[1] || m[5]);
  const harmonic = Boolean(m[2] && m[4]);
  return { fret, tied, harmonic };
}

/**
 * Splits whitespace-separated or fused single-digit fret runs (e.g. `"2 0"`, `"353"`, `"010"`)
 * into individual positioned tokens while keeping valid two-digit frets (`10`..`24`) intact.
 */
export function expandTextItemToTokens(
  rawStr: string,
  baseX: number,
  baseY: number,
  totalW: number,
  h: number,
): PositionedToken[] {
  const trimmed = rawStr.trim();
  if (!trimmed) return [];

  if (/^(?:\(?<?\d{1,2}>?\)?\s+)+\(?<?\d{1,2}>?\)?$/.test(trimmed)) {
    const parts = trimmed.split(/\s+/);
    const stepW = totalW / parts.length;
    return parts.map((str, idx) => ({ str, x: baseX + idx * stepW, y: baseY, w: stepW, h }));
  }

  // Fused 3+ digit string (e.g. "353", "010", "3131" in dense Guitar Pro tremolos) -> split single digits
  if (/^\d{3,}$/.test(trimmed)) {
    const chars = trimmed.split('');
    const stepW = totalW / chars.length;
    return chars.map((str, idx) => ({ str, x: baseX + idx * stepW, y: baseY, w: stepW, h }));
  }

  return [{ str: trimmed, x: baseX, y: baseY, w: totalW, h }];
}

/**
 * Assigns strictly increasing step indices in `[0, steps - 1]` for sorted columns.
 * Guarantees zero right-edge collisions whenever `steps >= rawTargets.length`.
 */
export function assignMonotonicSteps(rawTargets: readonly number[], steps: number): number[] {
  const n = rawTargets.length;
  if (n === 0) return [];
  const out = rawTargets.map((t) => Math.max(0, Math.min(steps - 1, Math.round(t))));
  for (let i = 1; i < n; i++) {
    if (out[i]! <= out[i - 1]!) out[i] = out[i - 1]! + 1;
  }
  if (out[n - 1]! >= steps) {
    out[n - 1] = steps - 1;
    for (let i = n - 2; i >= 0; i--) {
      if (out[i]! >= out[i + 1]!) out[i] = Math.max(0, out[i + 1]! - 1);
    }
  }
  return out;
}

/** Traces x-bounded dashed P.M. horizontal segments starting from a `P.M.` token. */
function tracePmHorizontalSpan(
  pmTok: PositionedToken,
  lines: readonly VectorLine[],
  bx1: number,
  gap: number,
): readonly [number, number] {
  const yRef = pmTok.y + pmTok.h * 0.35;
  const dashes = lines
    .filter((l) => {
      if (Math.abs(l.y1 - l.y0) > 1.5) return false;
      const ly = 0.5 * (l.y0 + l.y1);
      if (Math.abs(ly - yRef) > gap * 0.7) return false;
      const lx0 = Math.min(l.x0, l.x1);
      const lx1 = Math.max(l.x0, l.x1);
      const len = lx1 - lx0;
      return lx0 >= pmTok.x && lx1 <= bx1 + gap && len >= 1.5 && len <= gap * 2.5;
    })
    .map((l) => [Math.min(l.x0, l.x1), Math.max(l.x0, l.x1)] as const)
    .sort((a, b) => a[0] - b[0]);

  let endX = pmTok.x + pmTok.w;
  for (const [dx0, dx1] of dashes) {
    if (dx0 - endX <= gap * 1.8) endX = Math.max(endX, dx1);
  }
  return [pmTok.x - gap * 0.35, endX + gap * 0.45];
}

/** Extracts section header, BPM, P.M. spans, bends, H/P, vibrato, and diagonal slides in one bar. */
export function detectBarArticulations(
  tokens: readonly PositionedToken[],
  lines: readonly VectorLine[],
  yTop: number,
  yBot: number,
  bx0: number,
  bx1: number,
  gap: number,
): BarVectorArticulations {
  let section: string | undefined;
  let barBpm: number | undefined;
  const pmRanges: Array<readonly [number, number]> = [];
  const bendXs: number[] = [];
  const hpMarks: Array<{ x: number; kind: 'h' | 'p' }> = [];
  const vibRanges: Array<readonly [number, number]> = [];

  for (const tok of tokens) {
    const cx = tok.x + tok.w * 0.5;
    if (cx < bx0 - gap * 0.6 || cx > bx1 + gap * 0.6) continue;

    const isAbove = tok.y > yTop + gap * 0.25 && tok.y <= yTop + gap * 4.2;
    const isBelow = tok.y < yBot - gap * 0.25 && tok.y >= yBot - gap * 3.8;

    if (isAbove) {
      const bpmM = /=\s*(\d{2,3})\b/.exec(tok.str);
      if (bpmM) {
        const v = Number(bpmM[1]);
        if (v >= 40 && v <= 260) barBpm = v;
      } else if (/^P\.?M\.?/i.test(tok.str)) {
        pmRanges.push(tracePmHorizontalSpan(tok, lines, bx1, gap));
      } else if (BEND_LABEL_RE.test(tok.str)) {
        bendXs.push(cx);
      } else if (/^[HP]$/i.test(tok.str)) {
        hpMarks.push({ x: cx, kind: tok.str.toLowerCase() as 'h' | 'p' });
      } else if (SMUF_VIBRATO_RE.test(tok.str)) {
        vibRanges.push([tok.x - gap * 0.3, tok.x + tok.w + gap * 0.3]);
      } else if (
        !section &&
        cx >= bx0 - gap * 0.5 &&
        !IGNORE_SECTION_RE.test(tok.str) &&
        tok.str.length >= 3 &&
        tok.str.length <= 28 &&
        /^[A-Za-z]/.test(tok.str)
      ) {
        section = tok.str;
      }
    } else if (isBelow && /^P\.?M\.?/i.test(tok.str)) {
      pmRanges.push(tracePmHorizontalSpan(tok, lines, bx1, gap));
    }
  }

  const slideLines = lines
    .filter((l) => {
      const dx = Math.abs(l.x1 - l.x0);
      const dy = Math.abs(l.y1 - l.y0);
      if (dx < 2.2 || dy < 1.5 || dx > gap * 3.2 || dy > gap * 1.6) return false;
      const slope = dy / dx;
      if (slope < 0.22 || slope > 2.6) return false;
      const xm = 0.5 * (l.x0 + l.x1);
      const ym = 0.5 * (l.y0 + l.y1);
      return xm >= bx0 && xm <= bx1 && ym >= yBot - gap * 0.3 && ym <= yTop + gap * 0.3;
    })
    .map((l) => ({
      x0: Math.min(l.x0, l.x1),
      x1: Math.max(l.x0, l.x1),
      ym: 0.5 * (l.y0 + l.y1),
    }));

  return { section, barBpm, pmRanges, bendXs, hpMarks, vibRanges, slideLines };
}

/** Attaches vector bends, H/P, slides, vibrato, and x-bounded P.M. onto detected bar notes. */
export function attachBarArticulations(
  rawNotes: readonly RawVectorNote[],
  art: BarVectorArticulations,
  gap: number,
): void {
  if (rawNotes.length === 0) return;

  for (const bx of art.bendXs) {
    const nearest = rawNotes
      .filter((n) => !n.tied && Math.abs(n.x - bx) <= gap * 2.2)
      .sort((a, b) => Math.abs(a.x - bx) - Math.abs(b.x - bx))[0];
    if (nearest) nearest.technique = 'b';
  }

  for (const mark of art.hpMarks) {
    const candidate = rawNotes
      .filter((n) => !n.tied && n.x <= mark.x + gap * 0.8 && mark.x - n.x <= gap * 2.4)
      .sort((a, b) => Math.abs(a.x - mark.x) - Math.abs(b.x - mark.x))[0];
    if (candidate && !candidate.technique) candidate.technique = mark.kind;
  }

  for (const sl of art.slideLines) {
    const candidate = rawNotes
      .filter((n) => !n.tied && Math.abs(n.y - sl.ym) <= gap * 0.65 && n.x <= sl.x1 + gap * 0.4 && sl.x0 - n.x <= gap * 1.4)
      .sort((a, b) => Math.abs(a.x - sl.x0) - Math.abs(b.x - sl.x0))[0];
    if (candidate && !candidate.technique) candidate.technique = 's';
  }

  for (const nt of rawNotes) {
    if (nt.tied || nt.technique) continue;
    if (art.vibRanges.some(([vx0, vx1]) => nt.x >= vx0 && nt.x <= vx1)) {
      nt.technique = 'v';
    } else if (art.pmRanges.some(([px0, px1]) => nt.x >= px0 && nt.x <= px1)) {
      nt.technique = 'pm';
    }
  }
}
