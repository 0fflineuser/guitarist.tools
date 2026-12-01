import type { TabTrack, UploadedTabSong } from './tabModel';
import {
  SONGS_FOLDER_ID,
  type CustomTabDocument,
  type TabFolder,
  type TabLibraryState,
} from './tabBuilder';

const SONGS_FOLDER_NAME = 'Songs';

/** Finds an existing Songs directory (preferring root level) or returns null. */
export function findSongsFolder(folders: readonly TabFolder[]): TabFolder | null {
  const byId = folders.find((f) => f.id === SONGS_FOLDER_ID);
  if (byId) return byId;

  const rootByName = folders.find(
    (f) => f.parentId === null && f.name.trim().toLowerCase() === 'songs',
  );
  if (rootByName) return rootByName;

  return folders.find((f) => f.name.trim().toLowerCase() === 'songs') ?? null;
}

/** Ensures a `Songs` directory exists in the tab library without mutating input state. */
export function ensureSongsFolder(library: TabLibraryState): {
  library: TabLibraryState;
  songsFolderId: string;
  changed: boolean;
} {
  const existing = findSongsFolder(library.folders);
  if (existing) {
    return { library, songsFolderId: existing.id, changed: false };
  }

  const now = new Date().toISOString();
  const songsFolder: TabFolder = {
    id: SONGS_FOLDER_ID,
    name: SONGS_FOLDER_NAME,
    parentId: null,
    createdAt: now,
    updatedAt: now,
  };

  return {
    library: {
      ...library,
      folders: [songsFolder, ...library.folders],
    },
    songsFolderId: songsFolder.id,
    changed: true,
  };
}

/** Converts a legacy `UploadedTabSong` track into an editable `CustomTabDocument`. */
export function uploadedTrackToCustomTab(
  song: UploadedTabSong,
  track: TabTrack,
  folderId: string,
): CustomTabDocument {
  const title = song.tracks.length > 1 ? `${song.title} — ${track.name}` : song.title;
  const timestamp = song.updatedAt || new Date().toISOString();
  return {
    id: `migrated-${song.id}-${track.id}`,
    title,
    artist: song.artist,
    folderId,
    bpm: track.bpm || song.bpm || 120,
    ...(track.tuning ? { tuning: track.tuning } : {}),
    role: track.role,
    trackName: track.name,
    ...(track.sourceFileName ? { sourceFileName: track.sourceFileName } : {}),
    bars: track.bars,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function buildTabSignature(title: string, artist: string, barCount: number): string {
  return `${title.trim().toLowerCase()}|${artist.trim().toLowerCase()}|${barCount}`;
}

/**
 * Idempotently migrates legacy `practice.json` `tabSongs` into the unified `Songs` folder
 * of `TabLibraryState`, skipping songs that already exist by ID or `(title, artist, barCount)`.
 */
export function migrateUploadedTabSongsToLibrary(
  library: TabLibraryState,
  legacySongs: readonly UploadedTabSong[],
): {
  library: TabLibraryState;
  migratedCount: number;
} {
  const ensured = ensureSongsFolder(library);
  if (legacySongs.length === 0) {
    return { library: ensured.library, migratedCount: 0 };
  }

  const existingIds = new Set(ensured.library.tabs.map((t) => t.id));
  const existingSignatures = new Set(
    ensured.library.tabs.map((t) => buildTabSignature(t.title, t.artist, t.bars.length)),
  );

  const addedTabs: CustomTabDocument[] = [];
  for (const song of legacySongs) {
    for (const track of song.tracks) {
      if (track.bars.length === 0) continue;
      const doc = uploadedTrackToCustomTab(song, track, ensured.songsFolderId);
      const sig = buildTabSignature(doc.title, doc.artist, doc.bars.length);
      if (existingIds.has(doc.id) || existingSignatures.has(sig)) continue;
      existingIds.add(doc.id);
      existingSignatures.add(sig);
      addedTabs.push(doc);
    }
  }

  if (addedTabs.length === 0) {
    return { library: ensured.library, migratedCount: 0 };
  }

  return {
    library: {
      ...ensured.library,
      tabs: [...addedTabs, ...ensured.library.tabs],
    },
    migratedCount: addedTabs.length,
  };
}
