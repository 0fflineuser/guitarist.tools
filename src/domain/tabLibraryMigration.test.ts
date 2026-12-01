import { describe, expect, it } from 'vitest';
import { createDefaultTabLibrary, SONGS_FOLDER_ID } from './tabBuilder';
import { parseAsciiTabToBars, type UploadedTabSong } from './tabModel';
import {
  ensureSongsFolder,
  findSongsFolder,
  migrateUploadedTabSongsToLibrary,
} from './tabLibraryMigration';

function makeLegacySong(overrides?: Partial<UploadedTabSong>): UploadedTabSong {
  const ascii = `e|----------------|\nB|----------------|\nG|----------------|\nD|--------5---7---|\nA|----3---3---5---|\nE|0-0-------------|`;
  const bars = parseAsciiTabToBars(ascii);
  return {
    id: 'tabsong-trooper',
    title: 'The Trooper',
    artist: 'Iron Maiden',
    bpm: 163,
    updatedAt: '2026-12-01T00:00:00.000Z',
    tracks: [
      {
        id: 'trk-rhythm',
        name: 'Rhythm Guitar',
        role: 'rhythm',
        bpm: 163,
        rawAscii: ascii,
        bars,
      },
    ],
    ...overrides,
  };
}

describe('tabLibraryMigration', () => {
  it('ensures a root Songs folder exists without duplicating when already present', () => {
    const defaultLib = createDefaultTabLibrary();
    expect(findSongsFolder(defaultLib.folders)?.id).toBe(SONGS_FOLDER_ID);
    expect(ensureSongsFolder(defaultLib).changed).toBe(false);

    const withoutSongs = {
      ...defaultLib,
      folders: defaultLib.folders.filter((f) => f.id !== SONGS_FOLDER_ID),
    };
    const ensured = ensureSongsFolder(withoutSongs);
    expect(ensured.changed).toBe(true);
    expect(ensured.songsFolderId).toBe(SONGS_FOLDER_ID);
    expect(ensured.library.folders[0]?.name).toBe('Songs');
    expect(ensured.library.folders[0]?.parentId).toBeNull();
  });

  it('migrates legacy uploaded songs into the Songs directory idempotently while preserving role and bars', () => {
    const base = createDefaultTabLibrary();
    const singleTrack = makeLegacySong();
    const multiTrack = makeLegacySong({
      id: 'tabsong-multi',
      title: 'Holy Diver',
      artist: 'Dio',
      bpm: 92,
      tracks: [
        { ...singleTrack.tracks[0]!, id: 'trk-r', name: 'Rhythm Guitar', role: 'rhythm', bpm: 92 },
        { ...singleTrack.tracks[0]!, id: 'trk-s', name: 'Solo Section', role: 'solo', bpm: 92 },
      ],
    });

    const firstPass = migrateUploadedTabSongsToLibrary(base, [singleTrack, multiTrack]);
    expect(firstPass.migratedCount).toBe(3);

    const inSongs = firstPass.library.tabs.filter((t) => t.folderId === SONGS_FOLDER_ID);
    expect(inSongs.map((t) => t.title)).toEqual([
      'The Trooper',
      'Holy Diver — Rhythm Guitar',
      'Holy Diver — Solo Section',
    ]);
    expect(inSongs[0]?.role).toBe('rhythm');
    expect(inSongs[2]?.role).toBe('solo');
    expect(inSongs[0]?.bars.length).toBeGreaterThan(0);

    // Second pass must be completely idempotent (zero duplicates)
    const secondPass = migrateUploadedTabSongsToLibrary(firstPass.library, [singleTrack, multiTrack]);
    expect(secondPass.migratedCount).toBe(0);
    expect(secondPass.library.tabs).toHaveLength(firstPass.library.tabs.length);
  });
});
