import type { PracticeData, SongProgressState } from '../domain/types';
import { SONG_LADDER } from '../data/songs';
import { createDefaultCustomWorkouts } from '../data/presets';
import { createStarterTabSongs } from '../domain/tabModel';
import { createDefaultNamConfig, createDefaultPedalboard } from '../domain/pedalboard';

const STORAGE_KEY = 'guitarist_tools_v2_data';

export function createInitialPracticeData(): PracticeData {
  const songProgress: Record<string, SongProgressState> = {};
  for (const song of SONG_LADDER) {
    songProgress[song.id] = {
      rhythmStatus: song.defaultRhythmStatus,
      soloStatus: song.defaultSoloStatus,
    };
  }

  return {
    version: 2,
    activeStageId: 'stage-1',
    graduatedStageIds: [],
    activeSongId: 'seek-and-destroy',
    activeSongPart: 'rhythm',
    routineLength: 'full',
    songProgress,
    stageOverrides: {},
    lastBpmByExercise: {},
    bpmLogs: [],
    sessions: [],
    customWorkouts: createDefaultCustomWorkouts(),
    tabSongs: createStarterTabSongs(),
    pedalboard: createDefaultPedalboard(),
    metronomeSound: 'woodblock',
  };
}

export function loadPracticeData(): PracticeData {
  const defaults = createInitialPracticeData();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PracticeData>;
    if (!parsed || parsed.version !== 2) return defaults;
    return {
      ...defaults,
      ...parsed,
      songProgress: { ...defaults.songProgress, ...(parsed.songProgress ?? {}) },
      stageOverrides: parsed.stageOverrides ?? {},
      lastBpmByExercise: parsed.lastBpmByExercise ?? {},
      bpmLogs: Array.isArray(parsed.bpmLogs) ? parsed.bpmLogs : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      customWorkouts: Array.isArray(parsed.customWorkouts) ? parsed.customWorkouts : defaults.customWorkouts,
      tabSongs: Array.isArray(parsed.tabSongs) ? parsed.tabSongs : defaults.tabSongs,
      pedalboard:
        parsed.pedalboard && Array.isArray(parsed.pedalboard.pedals)
          ? {
              pickup: parsed.pedalboard.pickup ?? defaults.pedalboard.pickup,
              pedals: parsed.pedalboard.pedals,
              nam: {
                ...createDefaultNamConfig(),
                ...(parsed.pedalboard.nam ?? {}),
                // Migrate legacy starter IDs to real bundled TONE3000 NAM captures
                activeProfileId:
                  parsed.pedalboard.nam?.activeProfileId &&
                  !parsed.pedalboard.nam.activeProfileId.startsWith('builtin-nam-')
                    ? parsed.pedalboard.nam.activeProfileId
                    : defaults.pedalboard.nam.activeProfileId,
                activeProfileName:
                  parsed.pedalboard.nam?.activeProfileId &&
                  !parsed.pedalboard.nam.activeProfileId.startsWith('builtin-nam-')
                    ? parsed.pedalboard.nam.activeProfileName
                    : defaults.pedalboard.nam.activeProfileName,
                activeIrId: parsed.pedalboard.nam?.activeIrId ?? defaults.pedalboard.nam.activeIrId,
                activeIrName: parsed.pedalboard.nam?.activeIrName ?? defaults.pedalboard.nam.activeIrName,
                cabEnabled: parsed.pedalboard.nam?.cabEnabled ?? true,
                enabled: parsed.pedalboard.nam?.enabled ?? true,
              },
            }
          : defaults.pedalboard,
    };
  } catch {
    return defaults;
  }
}

export function savePracticeData(data: PracticeData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Private browsing / quota errors fail gracefully.
  }
}
