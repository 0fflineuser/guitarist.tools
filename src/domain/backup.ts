import type { PracticeData } from './types';

export interface BackupEnvelope {
  app: 'guitarist.tools';
  schemaVersion: 2;
  exportedAt: string;
  data: PracticeData;
}

export type BackupParseResult =
  | { ok: true; data: PracticeData }
  | { ok: false; error: string };

/** Wraps practice state in a versioned, portable JSON envelope. */
export function serializeBackup(data: PracticeData): string {
  const envelope: BackupEnvelope = {
    app: 'guitarist.tools',
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    data,
  };
  return JSON.stringify(envelope, null, 2);
}

/** Validates and parses a JSON backup string, returning a safe result without throwing. */
export function parseBackup(raw: string, fallback: PracticeData): BackupParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Invalid JSON file. Could not parse backup.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Backup file format is unrecognized.' };
  }

  const record = parsed as Record<string, unknown>;
  if (record.app !== 'guitarist.tools' || record.schemaVersion !== 2 || !record.data || typeof record.data !== 'object') {
    return { ok: false, error: 'Unsupported backup format or schema version.' };
  }

  const payload = record.data as Partial<PracticeData>;
  const merged: PracticeData = {
    ...fallback,
    activeStageId: typeof payload.activeStageId === 'string' ? payload.activeStageId : fallback.activeStageId,
    graduatedStageIds: Array.isArray(payload.graduatedStageIds) ? payload.graduatedStageIds : fallback.graduatedStageIds,
    activeSongId: typeof payload.activeSongId === 'string' ? payload.activeSongId : fallback.activeSongId,
    activeSongPart: payload.activeSongPart === 'solo' ? 'solo' : 'rhythm',
    routineLength: payload.routineLength === 'quick' ? 'quick' : 'full',
    songProgress:
      payload.songProgress && typeof payload.songProgress === 'object'
        ? { ...fallback.songProgress, ...payload.songProgress }
        : fallback.songProgress,
    stageOverrides:
      payload.stageOverrides && typeof payload.stageOverrides === 'object'
        ? payload.stageOverrides
        : fallback.stageOverrides,
    lastBpmByExercise:
      payload.lastBpmByExercise && typeof payload.lastBpmByExercise === 'object'
        ? payload.lastBpmByExercise
        : fallback.lastBpmByExercise,
    bpmLogs: Array.isArray(payload.bpmLogs) ? payload.bpmLogs : fallback.bpmLogs,
    sessions: Array.isArray(payload.sessions) ? payload.sessions : fallback.sessions,
    customWorkouts: Array.isArray(payload.customWorkouts) ? payload.customWorkouts : fallback.customWorkouts,
    tabSongs: Array.isArray(payload.tabSongs) ? payload.tabSongs : fallback.tabSongs,
    metronomeSound:
      payload.metronomeSound === 'synth' || payload.metronomeSound === 'cowbell'
        ? payload.metronomeSound
        : 'woodblock',
  };

  return { ok: true, data: merged };
}
