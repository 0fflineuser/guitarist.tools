import { describe, expect, it } from 'vitest';
import { createNamModule, NamWasmModule } from '@opendaw/nam-wasm';
import { BUNDLED_NAM_PROFILES, parseNamProfileMetadata } from './namBuiltins';

async function loadNodeFs(): Promise<{
  readFileSync: (url: URL, encoding?: 'utf8') => Uint8Array | string;
}> {
  const fsModName = 'node:fs';
  return (await import(/* @vite-ignore */ fsModName)) as {
    readFileSync: (url: URL, encoding?: 'utf8') => Uint8Array | string;
  };
}

describe('Bundled Real TONE3000 Neural Amp Modeler (.nam) captures', () => {
  it('loads and runs real-time WASM inference on all 6 bundled .nam amp captures', async () => {
    const fs = await loadNodeFs();
    const bytes = fs.readFileSync(
      new URL('../../node_modules/@opendaw/nam-wasm/dist/nam.wasm', import.meta.url),
    ) as Uint8Array;
    const wasmBinary = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

    const em = await createNamModule({ wasmBinary });
    const nam = NamWasmModule.fromModule(em, 128);
    nam.setSampleRate(48000);
    const instanceId = nam.createInstance();

    const input = new Float32Array(128);
    for (let i = 0; i < input.length; i++) {
      input[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / 48000);
    }

    for (const profile of BUNDLED_NAM_PROFILES) {
      const json = fs.readFileSync(
        new URL(`../../public/${profile.assetPath!}`, import.meta.url),
        'utf8',
      ) as string;

      const parsedMeta = parseNamProfileMetadata(json, profile.fileName, profile.id);
      expect(parsedMeta.isArch2).toBe(true);

      const loaded = nam.loadModel(instanceId, json);
      expect(Boolean(loaded)).toBe(true);
      expect(Boolean(nam.hasModel(instanceId))).toBe(true);

      const output = new Float32Array(128);
      nam.process(instanceId, input, output);

      let maxAbs = 0;
      for (let i = 0; i < output.length; i++) {
        expect(Number.isFinite(output[i])).toBe(true);
        maxAbs = Math.max(maxAbs, Math.abs(output[i]!));
      }
      expect(maxAbs).toBeGreaterThan(0.01);
    }

    nam.destroyInstance(instanceId);
    nam.dispose();
  });
});
