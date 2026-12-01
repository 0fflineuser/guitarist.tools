/**
 * Pure TypeScript zero-dependency forward pass for our bundled 10 KB INT8 zero-shot Tab Glyph CNN.
 * Architecture: 1x28x20 -> Conv3x3(12)+ReLU+Pool2 -> Conv3x3(24)+ReLU+Pool2 -> Conv3x3(24)+ReLU+Pool2 -> FC(144->16).
 */
import {
  TAB_GLYPH_CLASSES,
  TAB_GLYPH_INPUT_H,
  TAB_GLYPH_INPUT_W,
  TAB_GLYPH_WEIGHTS,
  type QuantizedTensor,
} from './tabGlyphWeights';

export type TabGlyphClass = (typeof TAB_GLYPH_CLASSES)[number];

export interface GlyphPrediction {
  readonly label: TabGlyphClass;
  readonly confidence: number;
}

interface DecodedWeights {
  w1: Float32Array;
  b1: Float32Array;
  w2: Float32Array;
  b2: Float32Array;
  w3: Float32Array;
  b3: Float32Array;
  wf: Float32Array;
  bf: Float32Array;
}

let cachedWeights: DecodedWeights | null = null;
const bufC1 = new Float32Array(12 * 28 * 20);
const bufP1 = new Float32Array(12 * 14 * 10);
const bufC2 = new Float32Array(24 * 14 * 10);
const bufP2 = new Float32Array(24 * 7 * 5);
const bufC3 = new Float32Array(24 * 7 * 5);
const bufP3 = new Float32Array(24 * 3 * 2);
const bufLogits = new Float32Array(TAB_GLYPH_CLASSES.length);

function decodeInt8Tensor(qt: QuantizedTensor): Float32Array {
  const bin = globalThis.atob(qt.b64);
  const rawBytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) rawBytes[i] = bin.charCodeAt(i);
  const signed = new Int8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
  const out = new Float32Array(signed.length);
  for (let i = 0; i < signed.length; i++) {
    out[i] = signed[i]! * qt.scale;
  }
  return out;
}

function getWeights(): DecodedWeights {
  if (!cachedWeights) {
    cachedWeights = {
      w1: decodeInt8Tensor(TAB_GLYPH_WEIGHTS.w1),
      b1: decodeInt8Tensor(TAB_GLYPH_WEIGHTS.b1),
      w2: decodeInt8Tensor(TAB_GLYPH_WEIGHTS.w2),
      b2: decodeInt8Tensor(TAB_GLYPH_WEIGHTS.b2),
      w3: decodeInt8Tensor(TAB_GLYPH_WEIGHTS.w3),
      b3: decodeInt8Tensor(TAB_GLYPH_WEIGHTS.b3),
      wf: decodeInt8Tensor(TAB_GLYPH_WEIGHTS.wf),
      bf: decodeInt8Tensor(TAB_GLYPH_WEIGHTS.bf),
    };
  }
  return cachedWeights;
}

function conv3x3Relu(
  inp: Float32Array,
  cIn: number,
  h: number,
  w: number,
  wt: Float32Array,
  bs: Float32Array,
  cOut: number,
  dst: Float32Array,
): void {
  const hw = h * w;
  for (let co = 0; co < cOut; co++) {
    const coOff = co * hw;
    const wCo = co * cIn * 9;
    dst.fill(bs[co]!, coOff, coOff + hw);
    for (let ci = 0; ci < cIn; ci++) {
      const ciOff = ci * hw;
      const wOff = wCo + ci * 9;
      const k0 = wt[wOff]!, k1 = wt[wOff + 1]!, k2 = wt[wOff + 2]!;
      const k3 = wt[wOff + 3]!, k4 = wt[wOff + 4]!, k5 = wt[wOff + 5]!;
      const k6 = wt[wOff + 6]!, k7 = wt[wOff + 7]!, k8 = wt[wOff + 8]!;
      for (let y = 0; y < h; y++) {
        const yUp = y > 0;
        const yDn = y < h - 1;
        const r0 = ciOff + (y - 1) * w;
        const r1 = ciOff + y * w;
        const r2 = ciOff + (y + 1) * w;
        const dRow = coOff + y * w;
        for (let x = 0; x < w; x++) {
          let s = 0;
          if (yUp) {
            if (x > 0) s += inp[r0 + x - 1]! * k0;
            s += inp[r0 + x]! * k1;
            if (x < w - 1) s += inp[r0 + x + 1]! * k2;
          }
          if (x > 0) s += inp[r1 + x - 1]! * k3;
          s += inp[r1 + x]! * k4;
          if (x < w - 1) s += inp[r1 + x + 1]! * k5;
          if (yDn) {
            if (x > 0) s += inp[r2 + x - 1]! * k6;
            s += inp[r2 + x]! * k7;
            if (x < w - 1) s += inp[r2 + x + 1]! * k8;
          }
          dst[dRow + x] = dst[dRow + x]! + s;
        }
      }
    }
    for (let i = coOff; i < coOff + hw; i++) {
      if (dst[i]! < 0) dst[i] = 0;
    }
  }
}

function maxPool2x2(inp: Float32Array, c: number, h: number, w: number, dst: Float32Array): void {
  const oH = h >> 1;
  const oW = w >> 1;
  for (let ch = 0; ch < c; ch++) {
    const iOff = ch * h * w;
    const oOff = ch * oH * oW;
    for (let y = 0; y < oH; y++) {
      const r0 = iOff + y * 2 * w;
      const r1 = r0 + w;
      const dRow = oOff + y * oW;
      for (let x = 0; x < oW; x++) {
        const x2 = x * 2;
        let m = inp[r0 + x2]!;
        if (inp[r0 + x2 + 1]! > m) m = inp[r0 + x2 + 1]!;
        if (inp[r1 + x2]! > m) m = inp[r1 + x2]!;
        if (inp[r1 + x2 + 1]! > m) m = inp[r1 + x2 + 1]!;
        dst[dRow + x] = m;
      }
    }
  }
}

/** Centers an inverted grayscale ink patch (0=bg, 1=ink) into a 28x20 Float32Array preserving aspect ratio. */
export function cropPatchToGlyphTensor(
  patch: Float32Array,
  patchW: number,
  patchH: number,
): Float32Array {
  let minX = patchW;
  let maxX = -1;
  let minY = patchH;
  let maxY = -1;
  for (let y = 0; y < patchH; y++) {
    const row = y * patchW;
    for (let x = 0; x < patchW; x++) {
      if (patch[row + x]! > 0.22) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const out = new Float32Array(TAB_GLYPH_INPUT_H * TAB_GLYPH_INPUT_W);
  if (maxX < minX || maxY < minY) return out;

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const scale = Math.min((TAB_GLYPH_INPUT_W - 2) / cropW, (TAB_GLYPH_INPUT_H - 2) / cropH);
  const nw = Math.max(1, Math.round(cropW * scale));
  const nh = Math.max(1, Math.round(cropH * scale));
  const x0 = Math.floor((TAB_GLYPH_INPUT_W - nw) / 2);
  const y0 = Math.floor((TAB_GLYPH_INPUT_H - nh) / 2);

  for (let dy = 0; dy < nh; dy++) {
    const sy = ((dy + 0.5) / nh) * cropH - 0.5;
    const sy0 = Math.max(0, Math.min(cropH - 1, Math.floor(sy)));
    const sy1 = Math.min(cropH - 1, sy0 + 1);
    const fy = Math.max(0, sy - sy0);
    for (let dx = 0; dx < nw; dx++) {
      const sx = ((dx + 0.5) / nw) * cropW - 0.5;
      const sx0 = Math.max(0, Math.min(cropW - 1, Math.floor(sx)));
      const sx1 = Math.min(cropW - 1, sx0 + 1);
      const fx = Math.max(0, sx - sx0);

      const v00 = patch[(minY + sy0) * patchW + (minX + sx0)]!;
      const v01 = patch[(minY + sy0) * patchW + (minX + sx1)]!;
      const v10 = patch[(minY + sy1) * patchW + (minX + sx0)]!;
      const v11 = patch[(minY + sy1) * patchW + (minX + sx1)]!;
      const val = (v00 * (1 - fx) + v01 * fx) * (1 - fy) + (v10 * (1 - fx) + v11 * fx) * fy;
      out[(y0 + dy) * TAB_GLYPH_INPUT_W + (x0 + dx)] = val;
    }
  }
  return out;
}

/** Classifies a normalized 28x20 glyph tensor using the bundled INT8 zero-shot CNN. */
export function classifyGlyphTensor(tensor: Float32Array): GlyphPrediction {
  const w = getWeights();
  conv3x3Relu(tensor, 1, 28, 20, w.w1, w.b1, 12, bufC1);
  maxPool2x2(bufC1, 12, 28, 20, bufP1);
  conv3x3Relu(bufP1, 12, 14, 10, w.w2, w.b2, 24, bufC2);
  maxPool2x2(bufC2, 24, 14, 10, bufP2);
  conv3x3Relu(bufP2, 24, 7, 5, w.w3, w.b3, 24, bufC3);
  maxPool2x2(bufC3, 24, 7, 5, bufP3);

  const nClasses = TAB_GLYPH_CLASSES.length;
  let maxLogit = -Infinity;
  let bestIdx = 0;
  for (let o = 0; o < nClasses; o++) {
    let sum = w.bf[o]!;
    const off = o * 144;
    for (let i = 0; i < 144; i++) {
      sum += bufP3[i]! * w.wf[off + i]!;
    }
    bufLogits[o] = sum;
    if (sum > maxLogit) {
      maxLogit = sum;
      bestIdx = o;
    }
  }

  let expSum = 0;
  for (let o = 0; o < nClasses; o++) {
    expSum += Math.exp(bufLogits[o]! - maxLogit);
  }
  const confidence = expSum > 0 ? 1 / expSum : 0;
  return {
    label: TAB_GLYPH_CLASSES[bestIdx]!,
    confidence,
  };
}
