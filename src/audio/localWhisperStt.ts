import { isTauriRuntime } from './nativeRhythmBridge';
import { getTracksEngineStatus, startTracksEngine } from '../tracks/tracksApi';
import type { TracksEngineStatus } from '../tracks/types';

export interface LocalSttStatus {
  readonly available: boolean;
  readonly loaded: boolean;
  readonly model: string;
  readonly cacheDir?: string;
  readonly apiBaseUrl: string | null;
}

export interface LocalTranscriptionResult {
  readonly transcript: string;
  readonly model: string;
  readonly elapsedMs: number;
}

/** Ensures the local Python sidecar is running on Desktop and returns its API base URL. */
export async function ensureLocalSttApiUrl(autoStart = true): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error('Local Whisper speech-to-text requires the Desktop app.');
  }
  let status = await getTracksEngineStatus();
  if (!status?.pythonReady && !status?.sttReady) {
    throw new Error('Local Whisper runtime is not installed yet. Enable Smart speech to text features in Settings.');
  }
  if (!status.running) {
    if (!autoStart) {
      throw new Error('Local engine is not running yet.');
    }
    status = await startTracksEngine();
  }
  if (!status.running || !status.apiUrl) {
    throw new Error(status.error || 'Could not start the local speech-to-text engine.');
  }
  return status.apiUrl;
}

/** Installs `faster-whisper` into the local Python venv and starts/restarts the engine. */
export async function installLocalWhisperRuntime(): Promise<TracksEngineStatus> {
  if (!isTauriRuntime()) {
    throw new Error('Local Whisper installation requires the Desktop app.');
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<TracksEngineStatus>('install_local_stt');
}

/** Checks whether the local `faster-whisper` `/api/stt/status` endpoint is ready. */
export async function fetchLocalSttStatus(autoStart = false): Promise<LocalSttStatus> {
  if (!isTauriRuntime()) {
    return { available: false, loaded: false, model: 'base.en', apiBaseUrl: null };
  }
  try {
    const apiBaseUrl = await ensureLocalSttApiUrl(autoStart);
    const res = await fetch(`${apiBaseUrl}/stt/status`);
    if (!res.ok) {
      return { available: false, loaded: false, model: 'base.en', apiBaseUrl };
    }
    const json = (await res.json()) as {
      available?: boolean;
      loaded?: boolean;
      model?: string;
      cacheDir?: string;
    };
    return {
      available: Boolean(json.available),
      loaded: Boolean(json.loaded),
      model: json.model ?? 'base.en',
      cacheDir: json.cacheDir,
      apiBaseUrl,
    };
  } catch {
    return { available: false, loaded: false, model: 'base.en', apiBaseUrl: null };
  }
}

/** Downloads (if not yet cached) and loads the local Whisper `base.en` model (~145 MB). */
export async function prepareLocalWhisperModel(): Promise<LocalSttStatus> {
  const apiBaseUrl = await ensureLocalSttApiUrl(true);
  const res = await fetch(`${apiBaseUrl}/stt/prepare`, { method: 'POST' });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) detail = err.detail;
    } catch {
      // Keep status detail
    }
    throw new Error(detail);
  }
  const json = (await res.json()) as {
    available?: boolean;
    loaded?: boolean;
    model?: string;
    cacheDir?: string;
  };
  return {
    available: Boolean(json.available),
    loaded: Boolean(json.loaded),
    model: json.model ?? 'base.en',
    cacheDir: json.cacheDir,
    apiBaseUrl,
  };
}

/** Sends a 16 kHz mono WAV clip to the local `faster-whisper` endpoint for fast offline STT. */
export async function transcribeWithLocalWhisper(options: {
  readonly apiBaseUrl: string;
  readonly audioBlob: Blob;
  readonly prompt?: string;
  readonly signal?: AbortSignal;
}): Promise<LocalTranscriptionResult> {
  const form = new FormData();
  form.append('file', options.audioBlob, 'speech.wav');
  if (options.prompt?.trim()) {
    form.append('prompt', options.prompt.trim());
  }

  const response = await fetch(`${options.apiBaseUrl}/stt/transcribe`, {
    method: 'POST',
    body: form,
    signal: options.signal,
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const err = (await response.json()) as { detail?: string };
      if (err.detail) detail = err.detail;
    } catch {
      // Keep status detail
    }
    throw new Error(detail);
  }

  const payload = (await response.json()) as {
    transcript?: string;
    model?: string;
    elapsedMs?: number;
  };
  return {
    transcript: (payload.transcript ?? '').trim(),
    model: payload.model ?? 'whisper-base.en',
    elapsedMs: Number(payload.elapsedMs ?? 0),
  };
}
