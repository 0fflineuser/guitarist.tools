import type { TrackJobRecord, TracksEngineStatus, TracksHealthInfo } from './types';

const STORAGE_KEY = 'guitarist_tools_songs_library_cache_v1';

export interface SongsLibraryCacheSnapshot {
  readonly jobs: readonly TrackJobRecord[];
  readonly engineStatus: TracksEngineStatus | null;
  readonly health: TracksHealthInfo | null;
  readonly hasLoadedFromEngine: boolean;
}

interface PersistedSongsCache {
  readonly jobs: readonly TrackJobRecord[];
  readonly health: TracksHealthInfo | null;
}

let memorySnapshot: SongsLibraryCacheSnapshot | null = null;

function readPersistedSnapshot(): PersistedSongsCache | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedSongsCache>;
    if (!Array.isArray(parsed.jobs)) return null;
    return {
      jobs: parsed.jobs as TrackJobRecord[],
      health: parsed.health ?? null,
    };
  } catch {
    return null;
  }
}

function persistSnapshot(jobs: readonly TrackJobRecord[], health: TracksHealthInfo | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const payload: PersistedSongsCache = { jobs, health };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors; memory cache still stays warm
  }
}

/**
 * Synchronously reads the latest Songs library snapshot from memory (or localStorage on cold launch)
 * so the Songs view renders immediately without flashing an empty state.
 */
export function readSongsLibraryCache(): SongsLibraryCacheSnapshot {
  if (memorySnapshot) return memorySnapshot;
  const persisted = readPersistedSnapshot();
  memorySnapshot = {
    jobs: persisted?.jobs ?? [],
    engineStatus: null,
    health: persisted?.health ?? null,
    hasLoadedFromEngine: false,
  };
  return memorySnapshot;
}

/** Updates both memory and persistent cache with the latest list of track jobs. */
export function writeSongsLibraryJobs(
  jobs: readonly TrackJobRecord[],
  markLoaded = true,
): void {
  const current = readSongsLibraryCache();
  memorySnapshot = {
    ...current,
    jobs: [...jobs],
    hasLoadedFromEngine: markLoaded ? true : current.hasLoadedFromEngine,
  };
  persistSnapshot(memorySnapshot.jobs, memorySnapshot.health);
}

/** Updates the in-memory engine status and health metadata for zero-flicker route transitions. */
export function writeSongsEngineSnapshot(
  engineStatus: TracksEngineStatus | null,
  health: TracksHealthInfo | null,
): void {
  const current = readSongsLibraryCache();
  memorySnapshot = {
    ...current,
    engineStatus,
    health: health ?? current.health,
  };
  persistSnapshot(memorySnapshot.jobs, memorySnapshot.health);
}

/** Clears both memory and localStorage caches (primarily for unit tests). */
export function clearSongsLibraryCache(): void {
  memorySnapshot = null;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}
