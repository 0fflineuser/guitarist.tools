/**
 * Deterministic pixel-level 6-string guitar TAB staff detector & visual guide annotator.
 * Finds exact horizontal string-line Y coordinates in any rendered PDF page or system strip,
 * slices multi-system pages into high-resolution system strips, and overlays subtle
 * color-coded string guides (`1:e` .. `6:E`) so Vision OMR models never miscount string lines.
 */

export interface DetectedTabSystem {
  /** Exact Y pixel centers of the 6 horizontal staff lines: [e, B, G, D, A, E]. */
  lineYs: [number, number, number, number, number, number];
  /** Leftmost & rightmost X coordinates of the horizontal staff lines. */
  staffLeftX: number;
  staffRightX: number;
  /** Inclusive vertical crop bounds [cropTopY, cropBottomY] including section/articulations above and stems/P.M. below. */
  cropTopY: number;
  cropBottomY: number;
  /** Average vertical spacing between adjacent strings (px). */
  lineSpacing: number;
}

export const STRING_GUIDE_STYLES = [
  { num: 1, label: '1:e', hex: '#2563eb', tint: 'rgba(37, 99, 235, 0.28)' },
  { num: 2, label: '2:B', hex: '#16a34a', tint: 'rgba(22, 163, 74, 0.28)' },
  { num: 3, label: '3:G', hex: '#ca8a04', tint: 'rgba(202, 138, 4, 0.30)' },
  { num: 4, label: '4:D', hex: '#9333ea', tint: 'rgba(147, 51, 234, 0.30)' },
  { num: 5, label: '5:A', hex: '#0891b2', tint: 'rgba(8, 145, 178, 0.30)' },
  { num: 6, label: '6:E', hex: '#dc2626', tint: 'rgba(220, 38, 38, 0.30)' },
] as const;

interface HorizontalCandidate {
  y: number;
  minX: number;
  maxX: number;
  coverage: number;
}

/**
 * Scans an RGBA pixel buffer to locate all 6-line guitar TAB staves on the image.
 * Works on both full PDF pages (containing 4-8 systems) and individual extracted system strips.
 */
export function detectTabSystemsInRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): DetectedTabSystem[] {
  if (width < 120 || height < 40) return [];

  // 1. Measure dark-pixel horizontal coverage per row (staff lines are dark gray/black spans across >= 55% of width)
  const rawRows: Array<{ y: number; minX: number; maxX: number; coverage: number }> = [];
  const darkThreshold = 215; // catches anti-aliased light gray staff lines on white background

  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    let darkCount = 0;
    let minX = width;
    let maxX = 0;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x * 4;
      const lum = (rgba[idx]! * 77 + rgba[idx + 1]! * 150 + rgba[idx + 2]! * 29) >> 8;
      if (lum < darkThreshold) {
        darkCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    const coverage = darkCount / width;
    const spanRatio = (maxX - minX) / width;
    // Accept both full-width 4-bar systems and short final 1-bar coda systems (e.g. bar 259 of a song)
    if (coverage >= 0.08 && spanRatio >= 0.11 && darkCount / Math.max(1, maxX - minX + 1) >= 0.52) {
      rawRows.push({ y, minX, maxX, coverage });
    }
  }

  // 2. Collapse multi-pixel thick lines into single row centers, rejecting thick filled beams (> 5px tall)
  const lines: HorizontalCandidate[] = [];
  let i = 0;
  while (i < rawRows.length) {
    let j = i;
    while (j + 1 < rawRows.length && rawRows[j + 1]!.y <= rawRows[j]!.y + 1) {
      j++;
    }
    const thickness = rawRows[j]!.y - rawRows[i]!.y + 1;
    if (thickness <= 5) {
      let best = rawRows[i]!;
      let weightedY = 0;
      let totalW = 0;
      for (let k = i; k <= j; k++) {
        const r = rawRows[k]!;
        if (r.coverage > best.coverage) best = r;
        weightedY += r.y * r.coverage;
        totalW += r.coverage;
      }
      lines.push({
        y: Math.round(weightedY / Math.max(1e-6, totalW)),
        minX: best.minX,
        maxX: best.maxX,
        coverage: best.coverage,
      });
    }
    i = j + 1;
  }

  // 3. Group lines into evenly-spaced 6-line guitar TAB staves
  const systems: DetectedTabSystem[] = [];
  let cursor = 0;
  while (cursor + 5 < lines.length) {
    const slice = lines.slice(cursor, cursor + 6);
    const gaps: number[] = [];
    for (let g = 0; g < 5; g++) {
      gaps.push(slice[g + 1]!.y - slice[g]!.y);
    }
    const medianGap = [...gaps].sort((a, b) => a - b)[2]!;
    const minValidGap = Math.max(5, height * 0.004);
    const maxValidGap = Math.min(80, height * 0.16);

    const minXSpread = Math.max(...slice.map((l) => l.minX)) - Math.min(...slice.map((l) => l.minX));
    const maxXSpread = Math.max(...slice.map((l) => l.maxX)) - Math.min(...slice.map((l) => l.maxX));
    const alignedEdges = minXSpread <= width * 0.06 && maxXSpread <= width * 0.06;

    const isEven6LineStaff =
      alignedEdges &&
      medianGap >= minValidGap &&
      medianGap <= maxValidGap &&
      gaps.every((g) => Math.abs(g - medianGap) <= Math.max(2.5, medianGap * 0.22));

    if (isEven6LineStaff) {
      const lineYs = slice.map((l) => l.y) as [number, number, number, number, number, number];
      const staffLeftX = Math.min(...slice.map((l) => l.minX));
      const staffRightX = Math.max(...slice.map((l) => l.maxX));
      const padAbove = Math.round(medianGap * 3.8);
      const padBelow = Math.round(medianGap * 4.4);
      systems.push({
        lineYs,
        staffLeftX,
        staffRightX,
        cropTopY: Math.max(0, lineYs[0] - padAbove),
        cropBottomY: Math.min(height - 1, lineYs[5] + padBelow),
        lineSpacing: medianGap,
      });
      cursor += 6;
    } else {
      cursor += 1;
    }
  }

  // 4. Refine vertical crop boundaries between consecutive systems so adjacent rows never overlap or clip P.M./section headers
  for (let s = 0; s < systems.length - 1; s++) {
    const cur = systems[s]!;
    const next = systems[s + 1]!;
    if (cur.cropBottomY >= next.cropTopY) {
      // Split roughly 54% below current staff (rhythm stems + P.M. + lyrics) and 46% above next staff (section + bends)
      const gapSpan = next.lineYs[0] - cur.lineYs[5];
      const splitY = cur.lineYs[5] + Math.round(gapSpan * 0.56);
      cur.cropBottomY = Math.max(cur.lineYs[5] + 4, splitY);
      next.cropTopY = Math.min(next.lineYs[0] - 4, splitY);
    }
  }

  return systems;
}

/**
 * Draws a crisp annotated PNG canvas for a slice of 1-3 detected TAB systems from `sourceCanvas`:
 * - Adds a top color-key legend banner (`1:e` .. `6:E`)
 * - Tints each detected horizontal string line subtly with its unique string color
 * - Stamps crisp `1:e` .. `6:E` pill labels on BOTH left and right margins aligned to exact line Y!
 */
export function renderAnnotatedSystemsCanvas(
  sourceCanvas: HTMLCanvasElement,
  systems: readonly DetectedTabSystem[],
): HTMLCanvasElement {
  const srcW = sourceCanvas.width;
  const legendH = 38;
  const marginX = 58;
  const gapBetweenSystems = 14;

  let totalContentH = 0;
  for (const sys of systems) {
    totalContentH += sys.cropBottomY - sys.cropTopY + 1;
  }
  totalContentH += Math.max(0, systems.length - 1) * gapBetweenSystems;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = srcW + marginX * 2;
  outCanvas.height = legendH + totalContentH + 10;

  const ctx = outCanvas.getContext('2d');
  if (!ctx) return sourceCanvas;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);

  // Top legend bar so Vision OMR maps colors & numbers 1..6 deterministically
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, outCanvas.width, legendH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, legendH - 0.5);
  ctx.lineTo(outCanvas.width, legendH - 0.5);
  ctx.stroke();

  ctx.font = 'bold 14px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#0f172a';
  ctx.fillText('STRING LINE GUIDE:', 16, legendH / 2);

  let lx = 186;
  for (const st of STRING_GUIDE_STYLES) {
    ctx.fillStyle = st.hex;
    ctx.fillRect(lx, legendH / 2 - 5, 16, 10);
    ctx.fillStyle = '#0f172a';
    ctx.fillText(st.label, lx + 22, legendH / 2);
    lx += 82;
  }

  let destY = legendH + 4;
  for (const sys of systems) {
    const sliceH = sys.cropBottomY - sys.cropTopY + 1;
    ctx.drawImage(sourceCanvas, 0, sys.cropTopY, srcW, sliceH, marginX, destY, srcW, sliceH);

    const fontPx = Math.max(11, Math.min(15, Math.round(sys.lineSpacing * 0.58)));
    ctx.font = `bold ${fontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textBaseline = 'middle';

    for (let sIdx = 0; sIdx < 6; sIdx++) {
      const style = STRING_GUIDE_STYLES[sIdx]!;
      const y = destY + (sys.lineYs[sIdx]! - sys.cropTopY);

      // Subtle translucent color guide right along the horizontal string line (digits remain 100% legible)
      ctx.fillStyle = style.tint;
      ctx.fillRect(marginX + sys.staffLeftX, y - 2, sys.staffRightX - sys.staffLeftX, 4);

      // Crisp left & right edge string-number callouts
      ctx.fillStyle = style.hex;
      ctx.textAlign = 'right';
      ctx.fillText(style.label, marginX - 6, y);
      ctx.textAlign = 'left';
      ctx.fillText(style.label, marginX + srcW + 6, y);
    }

    ctx.textAlign = 'left';
    destY += sliceH + gapBetweenSystems;
  }

  return outCanvas;
}
