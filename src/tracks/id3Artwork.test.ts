import { describe, expect, it } from 'vitest';
import { extractEmbeddedId3Artwork } from './id3Artwork';

function buildMp3WithApic(imageBytes: Uint8Array, mime = 'image/jpeg'): ArrayBuffer {
  const mimeBytes = new TextEncoder().encode(`${mime}\0`);
  const descBytes = new Uint8Array([0]); // empty latin-1 description + NUL
  const apicPayload = new Uint8Array(1 + mimeBytes.length + 1 + descBytes.length + imageBytes.length);
  let pos = 0;
  apicPayload[pos++] = 0; // ISO-8859-1 encoding
  apicPayload.set(mimeBytes, pos);
  pos += mimeBytes.length;
  apicPayload[pos++] = 3; // Cover (front)
  apicPayload.set(descBytes, pos);
  pos += descBytes.length;
  apicPayload.set(imageBytes, pos);

  const frameSize = apicPayload.length;
  const tagSize = 10 + frameSize;
  const out = new Uint8Array(10 + tagSize);

  // ID3v2.3 header
  out.set(new TextEncoder().encode('ID3'), 0);
  out[3] = 3;
  out[4] = 0;
  out[5] = 0;
  out[6] = (tagSize >>> 21) & 0x7f;
  out[7] = (tagSize >>> 14) & 0x7f;
  out[8] = (tagSize >>> 7) & 0x7f;
  out[9] = tagSize & 0x7f;

  // APIC frame header
  out.set(new TextEncoder().encode('APIC'), 10);
  out[14] = (frameSize >>> 24) & 0xff;
  out[15] = (frameSize >>> 16) & 0xff;
  out[16] = (frameSize >>> 8) & 0xff;
  out[17] = frameSize & 0xff;
  out.set(apicPayload, 20);
  return out.buffer;
}

describe('extractEmbeddedId3Artwork', () => {
  it('should extract embedded JPEG cover art from an ID3v2.3 APIC frame', async () => {
    const fakeJpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00,
      0x01, 0xff, 0xd9,
    ]);
    const mp3Buffer = buildMp3WithApic(fakeJpeg, 'image/jpeg');

    const blob = extractEmbeddedId3Artwork(mp3Buffer);

    expect(blob).not.toBeNull();
    expect(blob?.type).toBe('image/jpeg');
    expect(blob?.size).toBe(fakeJpeg.length);
  });

  it('should return null for non-ID3 audio buffers such as WAV files', () => {
    const wavBytes = new TextEncoder().encode('RIFF....WAVEfmt ....data....');
    expect(extractEmbeddedId3Artwork(wavBytes.buffer)).toBeNull();
  });
});
