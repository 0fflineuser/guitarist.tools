import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import type {
  TrackJobRecord,
  TracksEngineStatus,
  TracksHealthInfo,
  TrackUploadOptions,
} from './types';

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

/** Queries the Rust sidecar manager for Track Extraction engine readiness and localhost API URL. */
export async function getTracksEngineStatus(): Promise<TracksEngineStatus | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<TracksEngineStatus>('get_tracks_engine_status');
}

/** Starts (or reuses) the local Python FastAPI Track Extraction sidecar bound to Desktop storage. */
export async function startTracksEngine(): Promise<TracksEngineStatus> {
  const invoke = await getInvoke();
  return invoke<TracksEngineStatus>('start_tracks_engine');
}

/** Creates the app-local Python venv, installs separation dependencies, and boots the engine. */
export async function setupTracksEngine(): Promise<TracksEngineStatus> {
  const invoke = await getInvoke();
  return invoke<TracksEngineStatus>('setup_tracks_engine');
}

/** Subscribes to live setup progress messages emitted by Rust during one-click engine setup. */
export async function subscribeTracksSetupLogs(onLog: (line: string) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<string>('tracks:setup-log', (event) => onLog(event.payload));
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { detail?: string };
    return payload.detail ?? `Request failed with status ${response.status}`;
  } catch {
    return `Request failed with status ${response.status}`;
  }
}

export async function fetchTracksHealth(apiBaseUrl: string): Promise<TracksHealthInfo> {
  const response = await fetch(`${apiBaseUrl}/health`);
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TracksHealthInfo;
}

export async function listTrackJobs(apiBaseUrl: string): Promise<TrackJobRecord[]> {
  const response = await fetch(`${apiBaseUrl}/jobs`);
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TrackJobRecord[];
}

export async function getTrackJob(apiBaseUrl: string, jobId: string): Promise<TrackJobRecord> {
  const response = await fetch(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}`);
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TrackJobRecord;
}

export async function uploadTrackForExtraction(
  apiBaseUrl: string,
  file: File,
  options: TrackUploadOptions,
): Promise<TrackJobRecord> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('mode', options.mode);
  formData.append('output_format', options.outputFormat);
  formData.append('split_guitar', String(options.splitGuitar));

  const response = await fetch(`${apiBaseUrl}/jobs`, {
    method: 'POST',
    body: formData,
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TrackJobRecord;
}

export async function deleteTrackJob(apiBaseUrl: string, jobId: string): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
}

export function subscribeToTrackJob(
  apiBaseUrl: string,
  jobId: string,
  onUpdate: (job: TrackJobRecord) => void,
  onError: () => void,
): () => void {
  const source = new EventSource(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/events`);
  const handleProgress = (event: MessageEvent<string>) => {
    try {
      const record = JSON.parse(event.data) as TrackJobRecord;
      onUpdate(record);
      if (record.status === 'completed' || record.status === 'failed') {
        source.close();
      }
    } catch {
      onError();
    }
  };

  source.addEventListener('progress', handleProgress as EventListener);
  source.onerror = () => {
    source.close();
    onError();
  };

  return () => {
    source.removeEventListener('progress', handleProgress as EventListener);
    source.close();
  };
}

export function stemAudioUrl(
  apiBaseUrl: string,
  jobId: string,
  stemId: string,
  download = false,
): string {
  const base = `${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/stems/${encodeURIComponent(stemId)}`;
  return download ? `${base}?download=true` : base;
}

export function downloadAllStemsUrl(apiBaseUrl: string, jobId: string): string {
  return `${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/download`;
}
