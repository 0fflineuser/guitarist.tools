import { isTauriRuntime } from '../audio/nativeRhythmBridge';

export interface SavedVideoRecording {
  readonly path: string;
  readonly fileName: string;
  readonly bytesWritten: number;
  readonly savedToMovies: boolean;
}

interface BeginRecordingResponse {
  readonly sessionId: string;
  readonly targetPath: string;
  readonly moviesDir: string;
}

interface FinishRecordingResponse {
  readonly savedPath: string;
  readonly bytesWritten: number;
}

export interface RecordingSink {
  readonly isDesktopMoviesSink: boolean;
  readonly appendChunk: (chunk: Blob) => Promise<void>;
  readonly finish: () => Promise<SavedVideoRecording>;
  readonly cancel: () => Promise<void>;
}

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

/** Extracts readable error text from Tauri string rejections and standard JS Error instances. */
export function formatRecordingError(err: unknown, fallback: string): string {
  if (typeof err === 'string' && err.trim().length > 0) return err.trim();
  if (err instanceof Error && err.message.trim().length > 0) return err.message.trim();
  if (
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message: unknown }).message === 'string'
  ) {
    const msg = (err as { message: string }).message.trim();
    if (msg.length > 0) return msg;
  }
  return fallback;
}

/** Returns the OS Movies/Videos directory path in Desktop mode, or null in web mode. */
export async function getDesktopMoviesDir(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<string>('get_movies_directory');
}

/** Reveals a saved recording in Finder / Explorer / file manager on desktop. */
export async function revealSavedVideo(path: string): Promise<void> {
  if (!isTauriRuntime() || !path) return;
  const invoke = await getInvoke();
  await invoke('reveal_saved_video', { path });
}

function extractBasename(fullPath: string, fallback: string): string {
  const parts = fullPath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? fallback;
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Opens a streaming recording sink:
 * - On Tauri Desktop: streams raw binary chunks directly into the user's Movies folder.
 * - In Web Browser: collects chunks and triggers an automatic download on stop.
 */
export async function openRecordingSink(
  fileName: string,
  mimeType: string,
): Promise<RecordingSink> {
  if (isTauriRuntime()) {
    const invoke = await getInvoke();
    const started = await invoke<BeginRecordingResponse>('begin_video_recording', {
      filename: fileName,
    });

    return {
      isDesktopMoviesSink: true,
      appendChunk: async (chunk: Blob) => {
        if (chunk.size === 0) return;
        const bytes = new Uint8Array(await chunk.arrayBuffer());
        await invoke<number>('append_video_recording_chunk', bytes, {
          headers: { 'x-recording-session-id': started.sessionId },
        });
      },
      finish: async () => {
        const saved = await invoke<FinishRecordingResponse>('finish_video_recording', {
          sessionId: started.sessionId,
        });
        return {
          path: saved.savedPath,
          fileName: extractBasename(saved.savedPath, fileName),
          bytesWritten: saved.bytesWritten,
          savedToMovies: true,
        };
      },
      cancel: async () => {
        await invoke('cancel_video_recording', { sessionId: started.sessionId }).catch(() => {});
      },
    };
  }

  const chunks: Blob[] = [];
  return {
    isDesktopMoviesSink: false,
    appendChunk: async (chunk: Blob) => {
      if (chunk.size > 0) chunks.push(chunk);
    },
    finish: async () => {
      const fullBlob = new Blob(chunks, { type: mimeType || 'video/mp4' });
      triggerBrowserDownload(fullBlob, fileName);
      return {
        path: fileName,
        fileName,
        bytesWritten: fullBlob.size,
        savedToMovies: false,
      };
    },
    cancel: async () => {
      chunks.length = 0;
    },
  };
}
