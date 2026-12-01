/**
 * Tier 1: Native Vector PDF Tab Extractor for digital-born tablature PDFs
 * (Guitar Pro, MuseScore, Songsterr, TuxGuitar, and guitarist.tools PDF exports).
 * Reads exact positioned fret text and vector staff/barline paths directly via `pdfjs-dist` (<50 ms).
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { StructuredBarInput, StructuredBarNoteInput } from '../../domain/tabModel';
import { extractPdfHeaderMeta } from './pdfXObjectExtractor';

interface PositionedToken {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface VectorLine {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface VectorPdfTabResult {
  readonly title?: string;
  readonly artist?: string;
  readonly bpm?: number;
  readonly bars: StructuredBarInput[];
}

const FRET_TOKEN_RE = /^\(?(\d{1,2})\)?$/;

function extractVectorLinesFromOps(
  fnArray: number[],
  argsArray: unknown[][],
  ops: { constructPath: number; moveTo: number; lineTo: number; rectangle: number; transform: number; save: number; restore: number },
): VectorLine[] {
  const lines: VectorLine[] = [];
  const stack: Array<[number, number, number, number, number, number]> = [];
  let ctm: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];

  const tx = (x: number, y: number): [number, number] => [
    ctm[0] * x + ctm[2] * y + ctm[4],
    ctm[1] * x + ctm[3] * y + ctm[5],
  ];

  const pushPathOps = (pathOps: number[], coords: number[]) => {
    let ci = 0;
    let cx = 0;
    let cy = 0;
    for (const op of pathOps) {
      if (op === ops.moveTo) {
        cx = coords[ci++] ?? 0;
        cy = coords[ci++] ?? 0;
      } else if (op === ops.lineTo) {
        const nx = coords[ci++] ?? cx;
        const ny = coords[ci++] ?? cy;
        const [ax, ay] = tx(cx, cy);
        const [bx, by] = tx(nx, ny);
        lines.push({ x0: ax, y0: ay, x1: bx, y1: by });
        cx = nx;
        cy = ny;
      } else if (op === ops.rectangle) {
        const rx = coords[ci++] ?? 0;
        const ry = coords[ci++] ?? 0;
        const rw = coords[ci++] ?? 0;
        const rh = coords[ci++] ?? 0;
        if (Math.abs(rh) <= 2.2 && Math.abs(rw) >= 80) {
          const [ax, ay] = tx(rx, ry + rh / 2);
          const [bx, by] = tx(rx + rw, ry + rh / 2);
          lines.push({ x0: ax, y0: ay, x1: bx, y1: by });
        } else if (Math.abs(rw) <= 2.2 && Math.abs(rh) >= 24) {
          const [ax, ay] = tx(rx + rw / 2, ry);
          const [bx, by] = tx(rx + rw / 2, ry + rh);
          lines.push({ x0: ax, y0: ay, x1: bx, y1: by });
        }
      }
    }
  };

  const pushDrawBuf = (buf: ArrayLike<number>) => {
    let i = 0;
    let cx = 0;
    let cy = 0;
    let sx = 0;
    let sy = 0;
    while (i < buf.length) {
      const cmd = buf[i++]!;
      if (cmd === 0) {
        // DrawOPS.moveTo (x, y)
        cx = buf[i++] ?? 0;
        cy = buf[i++] ?? 0;
        sx = cx;
        sy = cy;
      } else if (cmd === 1) {
        // DrawOPS.lineTo (x, y)
        const nx = buf[i++] ?? cx;
        const ny = buf[i++] ?? cy;
        const [ax, ay] = tx(cx, cy);
        const [bx, by] = tx(nx, ny);
        lines.push({ x0: ax, y0: ay, x1: bx, y1: by });
        cx = nx;
        cy = ny;
      } else if (cmd === 2) {
        // DrawOPS.curveTo (6 coords)
        cx = buf[i + 4] ?? cx;
        cy = buf[i + 5] ?? cy;
        i += 6;
      } else if (cmd === 3) {
        // DrawOPS.quadraticCurveTo (4 coords)
        cx = buf[i + 2] ?? cx;
        cy = buf[i + 3] ?? cy;
        i += 4;
      } else if (cmd === 4) {
        // DrawOPS.closePath
        cx = sx;
        cy = sy;
      } else {
        break;
      }
    }
  };

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]!;
    const args = argsArray[i] ?? [];
    if (fn === ops.save) {
      stack.push([...ctm]);
    } else if (fn === ops.restore) {
      ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    } else if (fn === ops.transform && args.length >= 6) {
      const [a, b, c, d, e, f] = args.map(Number) as [number, number, number, number, number, number];
      ctm = [
        ctm[0] * a + ctm[2] * b,
        ctm[1] * a + ctm[3] * b,
        ctm[0] * c + ctm[2] * d,
        ctm[1] * c + ctm[3] * d,
        ctm[0] * e + ctm[2] * f + ctm[4],
        ctm[1] * e + ctm[3] * f + ctm[5],
      ];
    } else if (fn === ops.constructPath && args.length >= 2) {
      const first = args[0];
      const second = args[1];
      if (Array.isArray(first) && Array.isArray(second)) {
        // pdfjs-dist v3/v4 format: constructPath([ops], [coords])
        pushPathOps(first as number[], second as number[]);
      } else if (typeof first === 'number' && Array.isArray(second)) {
        // pdfjs-dist v5/v6 format: constructPath(drawOp, [Float32Array], minMax)
        const inner = second[0];
        if (inner && typeof inner === 'object' && 'length' in inner) {
          pushDrawBuf(inner as ArrayLike<number>);
        } else {
          pushPathOps([first], second as number[]);
        }
      }
    } else if (fn === ops.rectangle && args.length >= 4) {
      pushPathOps([ops.rectangle], args.slice(0, 4).map(Number));
    }
  }
  return lines;
}

/**
 * Groups horizontal vector staff lines into 6-line (or 7/8-line) TAB systems sorted top-to-bottom.
 * Merges co-linear broken horizontal segments FIRST (>= 4 pt) so Guitar Pro / MuseScore / LilyPond
 * PDFs that break staff lines around dense fret numbers reconstruct complete string lines cleanly,
 * and uses fret-token density to disambiguate 6-line TAB staves from paired 5-line treble staves.
 */
function detectVectorSystems(
  lines: VectorLine[],
  tokens: PositionedToken[],
  stringCount: number,
): Array<{ staffYs: number[]; xMin: number; xMax: number; barXs: number[] }> {
  const rawHoriz = lines
    .filter((l) => Math.abs(l.y1 - l.y0) <= 1.2 && Math.abs(l.x1 - l.x0) >= 4)
    .map((l) => ({
      y: 0.5 * (l.y0 + l.y1),
      x0: Math.min(l.x0, l.x1),
      x1: Math.max(l.x0, l.x1),
      len: Math.abs(l.x1 - l.x0),
    }))
    .sort((a, b) => b.y - a.y); // PDF y goes bottom-up: higher y = top of page

  // Merge co-linear segments on the same y (±1.1 pt) BEFORE filtering by full staff span
  const clusters: Array<{ ySum: number; count: number; y: number; x0: number; x1: number; ink: number }> = [];
  for (const seg of rawHoriz) {
    const prev = clusters[clusters.length - 1];
    if (prev && Math.abs(prev.y - seg.y) <= 1.1) {
      prev.ySum += seg.y;
      prev.count++;
      prev.y = prev.ySum / prev.count;
      prev.x0 = Math.min(prev.x0, seg.x0);
      prev.x1 = Math.max(prev.x1, seg.x1);
      prev.ink += seg.len;
    } else {
      clusters.push({ ySum: seg.y, count: 1, y: seg.y, x0: seg.x0, x1: seg.x1, ink: seg.len });
    }
  }

  const mergedHoriz = clusters
    .filter((c) => {
      const span = c.x1 - c.x0;
      return span >= 80 && c.ink >= span * 0.18;
    })
    .map((c) => ({ y: c.y, x0: c.x0, x1: c.x1 }));

  const fretTokens = tokens.filter((t) => FRET_TOKEN_RE.test(t.str));

  // Find 6-line arithmetic progressions (y0, y0 - g, ..., y0 - 5g) — completely immune to
  // interleaved horizontal beam bars, ledger lines, or box borders between strings!
  const usedLineIdx = new Set<number>();
  const systems: Array<{ staffYs: number[]; xMin: number; xMax: number; barXs: number[] }> = [];

  for (let i = 0; i < mergedHoriz.length; i++) {
    if (usedLineIdx.has(i)) continue;
    const top = mergedHoriz[i]!;
    let bestMatch: { idxs: number[]; gap: number; err: number; frets: number } | null = null;

    for (let j = i + 1; j < mergedHoriz.length; j++) {
      if (usedLineIdx.has(j)) continue;
      const g = top.y - mergedHoriz[j]!.y;
      if (g < 4.5) continue;
      if (g > 24) break;

      const idxs = [i, j];
      let errSum = 0;
      let runningGap = g;
      let ok = true;
      for (let k = 2; k < stringCount; k++) {
        const prevY = mergedHoriz[idxs[idxs.length - 1]!]!.y;
        const targetY = prevY - runningGap;
        const tol = Math.max(1.8, runningGap * 0.22);
        let bestK = -1;
        let bestErr = tol;
        for (let m = idxs[idxs.length - 1]! + 1; m < mergedHoriz.length; m++) {
          if (usedLineIdx.has(m)) continue;
          const d = Math.abs(mergedHoriz[m]!.y - targetY);
          if (d < bestErr) { bestErr = d; bestK = m; }
          if (mergedHoriz[m]!.y < targetY - tol) break;
        }
        if (bestK < 0) { ok = false; break; }
        idxs.push(bestK);
        errSum += bestErr;
        runningGap = (top.y - mergedHoriz[bestK]!.y) / k;
      }
      if (!ok) continue;

      const group = idxs.map((idx) => mergedHoriz[idx]!);
      const yTop = group[0]!.y;
      const yBot = group[stringCount - 1]!.y;
      const avgGap = (yTop - yBot) / (stringCount - 1);
      const xMin = Math.min(...group.map((l) => l.x0));
      const xMax = Math.max(...group.map((l) => l.x1));
      const frets = fretTokens.filter((tok) => {
        const cx = tok.x + tok.w * 0.5;
        const cy = tok.y + tok.h * 0.28;
        return cx >= xMin - 4 && cx <= xMax + 4 && cy >= yBot - avgGap * 0.45 && cy <= yTop + avgGap * 0.45 && tok.h <= avgGap * 1.45;
      }).length;
      if (fretTokens.length > 0 && frets === 0) continue;

      if (!bestMatch || frets > bestMatch.frets || (frets === bestMatch.frets && errSum < bestMatch.err)) {
        bestMatch = { idxs, gap: avgGap, err: errSum, frets };
      }
    }

    if (!bestMatch) continue;
    for (const idx of bestMatch.idxs) usedLineIdx.add(idx);
    const group = bestMatch.idxs.map((idx) => mergedHoriz[idx]!);
    const meanGap = bestMatch.gap;
    const yTop = group[0]!.y;
    const yBot = group[stringCount - 1]!.y;
    const staffH = yTop - yBot;
    const xMin = Math.min(...group.map((g) => g.x0));
    const xMax = Math.max(...group.map((g) => g.x1));

    // Vertical barlines spanning this staff
    const barXsRaw = lines
      .filter((l) => {
        if (Math.abs(l.x1 - l.x0) > 1.8) return false;
        const x = 0.5 * (l.x0 + l.x1);
        if (x < xMin - 4 || x > xMax + 4) return false;
        const ly0 = Math.min(l.y0, l.y1);
        const ly1 = Math.max(l.y0, l.y1);
        return ly1 >= yTop - 3 && ly0 <= yBot + 3 && ly1 - ly0 >= staffH * 0.82;
      })
      .map((l) => 0.5 * (l.x0 + l.x1))
      .sort((a, b) => a - b);

    const barXs: number[] = [];
    for (const bx of barXsRaw) {
      if (barXs.length === 0 || bx - barXs[barXs.length - 1]! > meanGap * 1.4) {
        barXs.push(bx);
      }
    }
    if (barXs.length === 0 || barXs[0]! - xMin > meanGap * 2.5) barXs.unshift(xMin);
    if (xMax - barXs[barXs.length - 1]! > meanGap * 2.5) barXs.push(xMax);

    systems.push({ staffYs: group.map((g) => g.y), xMin, xMax, barXs });
  }
  return systems;
}

/**
 * Attempts Tier 1 native vector PDF extraction.
 * Returns `null` if the PDF lacks vector staves / fret text (e.g. raster Ultimate Guitar PDFs).
 */
export async function extractVectorPdfTabs(
  pdf: PDFDocumentProxy,
  ops: { constructPath: number; moveTo: number; lineTo: number; rectangle: number; transform: number; save: number; restore: number },
  stringCount = 6,
): Promise<VectorPdfTabResult | null> {
  const meta = await extractPdfHeaderMeta(pdf);
  const allBars: StructuredBarInput[] = [];
  let barNo = 1;
  let totalFretTokens = 0;

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const [textContent, opList] = await Promise.all([page.getTextContent(), page.getOperatorList()]);

    const tokens: PositionedToken[] = [];
    for (const item of textContent.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const tr = item.transform as number[];
      const rawStr = item.str.trim();
      const baseX = tr[4] ?? 0;
      const baseY = tr[5] ?? 0;
      const totalW = item.width || 6;
      const h = Math.abs(tr[3] ?? item.height ?? 8);
      // Split space-separated fret runs (e.g. "2 0", "7 7 7" in rapid Guitar Pro tremolos)
      if (/^(?:\(?\d{1,2}\)?\s+)+\(?\d{1,2}\)?$/.test(rawStr)) {
        const parts = rawStr.split(/\s+/);
        const stepW = totalW / parts.length;
        for (let pi = 0; pi < parts.length; pi++) {
          tokens.push({ str: parts[pi]!, x: baseX + pi * stepW, y: baseY, w: stepW, h });
        }
      } else {
        tokens.push({ str: rawStr, x: baseX, y: baseY, w: totalW, h });
      }
    }

    const lines = extractVectorLinesFromOps(opList.fnArray, opList.argsArray as unknown[][], ops);
    const systems = detectVectorSystems(lines, tokens, stringCount);
    page.cleanup();
    if (systems.length === 0) continue;

    for (const sys of systems) {
      const gap = (sys.staffYs[0]! - sys.staffYs[stringCount - 1]!) / (stringCount - 1);
      const yTop = sys.staffYs[0]!;
      const yBot = sys.staffYs[stringCount - 1]!;

      for (let b = 0; b < sys.barXs.length - 1; b++) {
        const bx0 = sys.barXs[b]!;
        const bx1 = sys.barXs[b + 1]!;
        if (bx1 - bx0 < gap * 1.8) continue;

        // Collect section label & BPM above this bar
        let section: string | undefined;
        let barBpm: number | undefined;
        let hasPm = false;
        const rawNotes: Array<{ s: number; f: number; x: number; tied: boolean }> = [];

        for (const tok of tokens) {
          const cx = tok.x + tok.w * 0.5;
          if (cx < bx0 - 2 || cx > bx1 + 2) continue;

          // Above staff: section header or tempo mark "= 180" or "P.M."
          if (tok.y > yTop + gap * 0.3 && tok.y <= yTop + gap * 3.8) {
            const bpmM = /=\s*(\d{2,3})\b/.exec(tok.str);
            if (bpmM) {
              const v = Number(bpmM[1]);
              if (v >= 40 && v <= 260) barBpm = v;
            } else if (/^P\.?M\.?/i.test(tok.str)) {
              hasPm = true;
            } else if (
              !section &&
              !/^\d+$/.test(tok.str) &&
              !/^(full|1\/2|h|p|s|v|tab)$/i.test(tok.str) &&
              tok.str.length >= 2 &&
              tok.str.length <= 28
            ) {
              section = tok.str;
            }
            continue;
          }

          // Below staff: P.M. indicator
          if (tok.y < yBot - gap * 0.3 && tok.y >= yBot - gap * 3.5 && /^P\.?M\.?/i.test(tok.str)) {
            hasPm = true;
            continue;
          }

          // Inside staff: fret digits (skip oversized time-signature digits like 4/4)
          if (tok.y < yBot - gap * 0.45 || tok.y > yTop + gap * 0.45) continue;
          if (tok.h > gap * 1.45) continue;
          const m = FRET_TOKEN_RE.exec(tok.str);
          if (!m) continue;
          const fret = Number(m[1]);
          if (fret < 0 || fret > 24) continue;

          // Match nearest string line (adjusting baseline y by +0.3*h)
          const cy = tok.y + tok.h * 0.28;
          let bestS = 0;
          let bestDist = Infinity;
          for (let s = 0; s < stringCount; s++) {
            const d = Math.abs(cy - sys.staffYs[s]!);
            if (d < bestDist) { bestDist = d; bestS = s; }
          }
          if (bestDist <= gap * 0.48) {
            rawNotes.push({
              s: bestS + 1,
              f: fret,
              x: cx,
              tied: tok.str.startsWith('(') || tok.str.endsWith(')'),
            });
            totalFretTokens++;
          }
        }

        // Quantize notes onto 8, 16, or 32 steps inside [bx0, bx1] (never merging two notes on the same string!)
        rawNotes.sort((a, b2) => a.x - b2.x);
        const cols: Array<Array<{ s: number; f: number; x: number; tied: boolean }>> = [];
        for (const nt of rawNotes) {
          const prev = cols[cols.length - 1];
          if (!prev || Math.abs(nt.x - prev[0]!.x) > gap * 0.48 || prev.some((p) => p.s === nt.s)) {
            cols.push([nt]);
          } else {
            prev.push(nt);
          }
        }

        const steps = cols.length > 16 ? Math.min(48, Math.max(32, cols.length)) : cols.length > 8 ? 16 : 8;
        const span = Math.max(1, bx1 - bx0);
        const usedSteps = new Set<number>();
        const notesOut: StructuredBarNoteInput[] = [];
        for (let ci = 0; ci < cols.length; ci++) {
          const col = cols[ci]!;
          const cx = col.reduce((a, v) => a + v.x, 0) / col.length;
          let step = Math.round(Math.max(0, Math.min(0.999, (cx - bx0) / span)) * (steps - 1));
          while (usedSteps.has(step) && step < steps - 1) step++;
          usedSteps.add(step);
          const nextCol = cols[ci + 1];
          const nextStep = nextCol
            ? Math.round(Math.max(0, Math.min(0.999, (nextCol[0]!.x - bx0) / span)) * (steps - 1))
            : steps;
          const d = Math.max(1, Math.min(steps - step, nextStep - step));

          const seen = new Set<number>();
          for (const nt of col) {
            if (seen.has(nt.s)) continue;
            seen.add(nt.s);
            notesOut.push({
              s: nt.s,
              f: nt.f,
              t: step,
              d,
              ...(hasPm && !nt.tied ? { k: 'pm' } : {}),
              ...(nt.tied ? { tie: true } : {}),
            });
          }
        }

        allBars.push({
          barNumber: barNo++,
          steps,
          notes: notesOut,
          ...(section ? { section } : {}),
          ...(barBpm ? { bpm: barBpm } : {}),
        });
      }
    }
  }

  if (allBars.length === 0 || totalFretTokens < 2) {
    return null;
  }

  return {
    title: meta.title,
    artist: meta.artist,
    bpm: meta.bpm,
    bars: allBars,
  };
}
