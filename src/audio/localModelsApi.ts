import { isTauriRuntime } from './nativeRhythmBridge';

export type LocalModelCategory = 'core-separation' | 'ultra-separation' | 'local-llm';

export interface LocalModelStatus {
  readonly id: string;
  readonly name: string;
  readonly category: LocalModelCategory;
  readonly description: string;
  readonly approxSizeMb: number;
  readonly recommended: boolean;
  readonly installed: boolean;
  readonly installedBytes: number;
}

export interface StandaloneEnvironmentSummary {
  readonly ffmpegBundled: boolean;
  readonly llamaServerBundled: boolean;
  readonly modelsCacheDir: string;
  readonly totalInstalledBytes: number;
  readonly models: readonly LocalModelStatus[];
}

export interface ModelDownloadProgress {
  readonly id: string;
  readonly status: string;
  readonly completed: number;
  readonly total: number;
  readonly percent: number | null;
}

export interface LocalLlmStatus {
  readonly binaryAvailable: boolean;
  readonly binaryPath: string | null;
  readonly running: boolean;
  readonly activeModel: string | null;
  readonly installedModels: readonly string[];
  readonly recommendedModel: string;
  readonly error: string | null;
}

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

/** Lists all curated local AI models and bundled sidecar availability on Desktop. */
export async function listLocalModels(): Promise<StandaloneEnvironmentSummary | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<StandaloneEnvironmentSummary>('list_local_models');
}

/** Downloads a curated model directly into `<app_data_dir>/models_cache/` with live progress events. */
export async function downloadLocalModel(modelId: string): Promise<LocalModelStatus> {
  const invoke = await getInvoke();
  return invoke<LocalModelStatus>('download_local_model', { modelId });
}

/** Removes a downloaded local model's weight files from disk to reclaim space. */
export async function deleteLocalModel(modelId: string): Promise<LocalModelStatus> {
  const invoke = await getInvoke();
  return invoke<LocalModelStatus>('delete_local_model', { modelId });
}

/** Subscribes to live `models:download-progress` Tauri events for model and runtime pack downloads. */
export async function subscribeModelDownloadProgress(
  onProgress: (event: ModelDownloadProgress) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<ModelDownloadProgress>('models:download-progress', (ev) => onProgress(ev.payload));
}

/** Queries the bundled `llama-server` (`llama.cpp`) runtime status and downloaded GGUF models. */
export async function getLocalLlmStatus(): Promise<LocalLlmStatus | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<LocalLlmStatus>('get_local_llm_status');
}

/** Starts bundled `llama-server` with the specified GGUF model ID. */
export async function startLocalLlm(modelId: string): Promise<LocalLlmStatus> {
  const invoke = await getInvoke();
  return invoke<LocalLlmStatus>('start_local_llm', { modelId });
}

/** Executes a structured JSON Schema chat completion against the bundled `llama-server`. */
export async function localLlmChatJson(args: {
  readonly modelId: string;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly formatSchema: Record<string, unknown>;
}): Promise<string> {
  const invoke = await getInvoke();
  return invoke<string>('local_llm_chat_json', {
    modelId: args.modelId,
    systemPrompt: args.systemPrompt,
    userPrompt: args.userPrompt,
    formatSchema: args.formatSchema,
  });
}
