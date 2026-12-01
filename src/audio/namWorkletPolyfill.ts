/**
 * Minimal global shims for `AudioWorkletGlobalScope` evaluated BEFORE `@opendaw/nam-wasm`
 * initializes. Unlike DedicatedWorkers, AudioWorkletGlobalScope omits `self`, `location`,
 * and sometimes `TextDecoder`, which causes Emscripten/Vite worker glue to throw before
 * `registerProcessor('nam-audio-processor', ...)` can execute.
 */
const workletGlobal = globalThis as Record<string, unknown>;

if (typeof workletGlobal.self === 'undefined') {
  workletGlobal.self = workletGlobal;
}

if (typeof workletGlobal.location === 'undefined') {
  workletGlobal.location = { href: '' };
}

if (typeof workletGlobal.TextDecoder === 'undefined') {
  workletGlobal.TextDecoder = class MinimalUtf8Decoder {
    decode(bytes?: Uint8Array): string {
      if (!bytes) return '';
      let out = '';
      for (let i = 0; i < bytes.length; i++) {
        out += String.fromCharCode(bytes[i]!);
      }
      return out;
    }
  };
}
