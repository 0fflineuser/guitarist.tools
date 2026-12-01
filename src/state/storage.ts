import type { PracticeData, SongProgressState } from '../domain/types';
import { SONG_LADDER } from '../data/songs';
import { createDefaultCustomWorkouts } from '../data/presets';
import { createStarterTabSongs, type UploadedTabSong } from '../domain/tabModel';
import { getVerifiedTabUpgradeForTitle, VERIFIED_TAB_REVISION } from '../data/verifiedTabs';
import {
  createDefaultNamConfig,
  createDefaultPedalboard,
  createDefaultSavedRigs,
} from '../domain/pedalboard';
import {
  DEFAULT_TRACK_STUDIO_PREFS,
  normalizeTrackStudioPreferences,
} from '../domain/trackStudioPrefs';
import { DEFAULT_GUITAR_TUNING_CONFIG, normalizeGuitarTuning } from '../domain/tuning';

const STORAGE_KEY = 'guitarist_tools_v2_data';

export const DEFAULT_LOCAL_AI_PREFS = {
  speechToRoutineEnabled: false,
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'qwen3:4b',
} as const;

export function repairExistingTabSongs(songs: UploadedTabSong[]): {
  songs: UploadedTabSong[];
  changed: boolean;
} {
  let anyChanged = false;
  const nextSongs = songs.map((song) => {
    const songUpgrade = getVerifiedTabUpgradeForTitle(song.title);
    let songChanged = false;
    const nextTracks = song.tracks.map((track) => {
      if (track.verifiedRevision === VERIFIED_TAB_REVISION) return track;
      const upgrade =
        songUpgrade ??
        getVerifiedTabUpgradeForTitle(`${song.title} ${track.name} ${track.sourceFileName ?? ''}`);
      if (!upgrade) return track;
      songChanged = true;
      anyChanged = true;
      return {
        ...track,
        bpm: upgrade.bpm,
        bars: upgrade.bars,
        rawAscii: upgrade.rawAscii,
        verifiedRevision: VERIFIED_TAB_REVISION,
      };
    });
    if (!songChanged) return song;
    return {
      ...song,
      bpm: songUpgrade?.bpm ?? song.bpm,
      tracks: nextTracks,
      updatedAt: new Date().toISOString(),
    };
  });
  return { songs: anyChanged ? nextSongs : songs, changed: anyChanged };
}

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
    savedRigs: createDefaultSavedRigs(),
    activeRigId: 'metal-5153',
    localAi: { ...DEFAULT_LOCAL_AI_PREFS },
    metronomeSound: 'woodblock',
    guitarTuning: DEFAULT_GUITAR_TUNING_CONFIG,
    trackStudio: { ...DEFAULT_TRACK_STUDIO_PREFS, trackMixByJobId: {} },
  };
}

/** Normalizes partial or legacy persisted PracticeData against current defaults. */
export function normalizePracticeData(parsed: Partial<PracticeData> | null | undefined): PracticeData {
  const defaults = createInitialPracticeData();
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
    activeTodayWorkoutId:
      typeof parsed.activeTodayWorkoutId === 'string' ? parsed.activeTodayWorkoutId : undefined,
    tabSongs: Array.isArray(parsed.tabSongs)
      ? repairExistingTabSongs(parsed.tabSongs).songs
      : defaults.tabSongs,
    savedRigs: (() => {
      if (!Array.isArray(parsed.savedRigs) || parsed.savedRigs.length === 0) {
        return defaults.savedRigs;
      }
      const dismissed = new Set(Array.isArray(parsed.dismissedFactoryRigIds) ? parsed.dismissedFactoryRigIds : []);
      const existingIds = new Set(parsed.savedRigs.map((r) => r.id));
      const newFactoryRigs = defaults.savedRigs.filter(
        (r) => !existingIds.has(r.id) && !dismissed.has(r.id),
      );
      return newFactoryRigs.length > 0 ? [...parsed.savedRigs, ...newFactoryRigs] : parsed.savedRigs;
    })(),
    dismissedFactoryRigIds: Array.isArray(parsed.dismissedFactoryRigIds)
      ? parsed.dismissedFactoryRigIds
      : undefined,
    activeRigId: typeof parsed.activeRigId === 'string' ? parsed.activeRigId : defaults.activeRigId,
    localAi: {
      speechToRoutineEnabled: Boolean(parsed.localAi?.speechToRoutineEnabled),
      ollamaBaseUrl:
        typeof parsed.localAi?.ollamaBaseUrl === 'string' && parsed.localAi.ollamaBaseUrl.trim()
          ? parsed.localAi.ollamaBaseUrl.trim()
          : DEFAULT_LOCAL_AI_PREFS.ollamaBaseUrl,
      ollamaModel:
        typeof parsed.localAi?.ollamaModel === 'string' && parsed.localAi.ollamaModel.trim()
          ? parsed.localAi.ollamaModel.trim()
          : DEFAULT_LOCAL_AI_PREFS.ollamaModel,
    },
    guitarTuning: normalizeGuitarTuning(parsed.guitarTuning),
    trackStudio: normalizeTrackStudioPreferences(parsed.trackStudio),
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
}

export function loadPracticeData(): PracticeData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialPracticeData();
    return normalizePracticeData(JSON.parse(raw) as Partial<PracticeData>);
  } catch {
    return createInitialPracticeData();
  }
}

export function savePracticeData(data: PracticeData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Private browsing / quota errors fail gracefully.
  }
}
