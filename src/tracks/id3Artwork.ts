/**
 * Lightweight ID3v2 APIC cover artwork extractor for MP3 files.
 * Preserves embedded album art when Desktop decodes MP3 audio natively to WAV prior to upload.
 */

const ID3_HEADER_SIZE = 10;
const ID3_FRAME_HEADER_SIZE = 10;
const MAX_PARSE_BYTES = 16 * 1024 * 1024; // 16 MiB cap for tag header scan

function readSyncsafeInt(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! & 0x7f) << 21) |
    ((bytes[offset + 1]! & 0x7f) << 14) |
    ((bytes[offset + 2]! & 0x7f) << 7) |
    (bytes[offset + 3]! & 0x7f)
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[start + i]!);
  }
  return out;
}

function findNullTerminator(bytes: Uint8Array, start: number, end: number, isUtf16: boolean): number {
  if (!isUtf16) {
    for (let i = start; i < end; i += 1) {
      if (bytes[i] === 0) return i + 1;
    }
    return -1;
  }
  for (let i = start; i + 1 < end; i += 2) {
    if (bytes[i] === 0 && bytes[i + 1] === 0) return i + 2;
  }
  return -1;
}

function parseApicFrame(bytes: Uint8Array, start: number, end: number): Blob | null {
  if (end - start < 16) return null;
  const encoding = bytes[start]!;
  const mimeEnd = findNullTerminator(bytes, start + 1, end, false);
  if (mimeEnd < 0 || mimeEnd >= end) return null;

  const rawMime = readAscii(bytes, start + 1, mimeEnd - (start + 1) - 1).trim().toLowerCase();
  const pictureTypeOffset = mimeEnd;
  const descStart = pictureTypeOffset + 1;
  if (descStart >= end) return null;

  const isUtf16 = encoding === 1 || encoding === 2;
  const imageStart = findNullTerminator(bytes, descStart, end, isUtf16);
  if (imageStart < 0 || imageStart >= end) return null;

  const payload = bytes.slice(imageStart, end);
  if (payload.byteLength < 16) return null;

  const mimeType =
    rawMime === 'image/png' || (payload[0] === 0x89 && payload[1] === 0x50)
      ? 'image/png'
      : 'image/jpeg';
  return new Blob([payload], { type: mimeType });
}

/**
 * Extracts the first embedded APIC cover image from an MP3 ArrayBuffer, or returns null.
 */
export function extractEmbeddedId3Artwork(buffer: ArrayBuffer): Blob | null {
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < ID3_HEADER_SIZE) return null;
  if (readAscii(bytes, 0, 3) !== 'ID3') return null;

  const majorVersion = bytes[3]!;
  if (majorVersion !== 3 && majorVersion !== 4) return null;

  const flags = bytes[5]!;
  const tagSize = readSyncsafeInt(bytes, 6);
  const tagEnd = Math.min(bytes.byteLength, ID3_HEADER_SIZE + tagSize, MAX_PARSE_BYTES);

  let cursor = ID3_HEADER_SIZE;
  if ((flags & 0x40) !== 0 && cursor + 4 <= tagEnd) {
    const extSize =
      majorVersion === 4 ? readSyncsafeInt(bytes, cursor) : readUint32BE(bytes, cursor) + 4;
    cursor += extSize;
  }

  while (cursor + ID3_FRAME_HEADER_SIZE <= tagEnd) {
    if (bytes[cursor] === 0) break;
    const frameId = readAscii(bytes, cursor, 4);
    const frameSize =
      majorVersion === 4 ? readSyncsafeInt(bytes, cursor + 4) : readUint32BE(bytes, cursor + 4);
    const payloadStart = cursor + ID3_FRAME_HEADER_SIZE;
    const payloadEnd = payloadStart + frameSize;
    if (frameSize <= 0 || payloadEnd > tagEnd) break;

    if (frameId === 'APIC') {
      const art = parseApicFrame(bytes, payloadStart, payloadEnd);
      if (art) return art;
    }
    cursor = payloadEnd;
  }

  return null;
}
