export type TrackGuitarMixPreference = 'split' | 'combined';

export interface TrackMixPreset {
  readonly masterVolume: number;
  readonly playbackRate?: number;
  readonly guitarMode?: TrackGuitarMixPreference;
  readonly stemVolumes: Readonly<Record<string, number>>;
}

export const MIN_SONG_PLAYBACK_RATE = 0.5;
export const MAX_SONG_PLAYBACK_RATE = 1.25;
export const DEFAULT_SONG_PLAYBACK_RATE = 1.0;

export function clampSongPlaybackRate(rate: number): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return DEFAULT_SONG_PLAYBACK_RATE;
  const clamped = Math.max(MIN_SONG_PLAYBACK_RATE, Math.min(MAX_SONG_PLAYBACK_RATE, rate));
  return Math.round(clamped * 100) / 100;
}

export const MIN_RECORDER_SPLIT_RATIO = 0.2;
export const MAX_RECORDER_SPLIT_RATIO = 0.55;
export const DEFAULT_RECORDER_SPLIT_RATIO = 0.3;

export const MIN_SYNCED_TAB_ZOOM = 0.75;
export const MAX_SYNCED_TAB_ZOOM = 2.0;
export const DEFAULT_SYNCED_TAB_ZOOM = 1.0;
export const SYNCED_TAB_ZOOM_STEP = 0.1;

export interface TrackStudioPreferences {
  readonly countInEnabled: boolean;
  readonly recordedGuitarGain: number;
  readonly recordedBackingGain: number;
  readonly smartMetronomeVolume: number;
  /** Width fraction allocated to the right-side Video Recorder pane (default 0.30 = 70% song / 30% video). */
  readonly recorderSplitRatio: number;
  /** Global zoom scale for synced tabs in Song mode (0.75–1.8, default 1.0). */
  readonly syncedTabZoom: number;
  readonly trackMixByJobId: Readonly<Record<string, TrackMixPreset>>;
}

export const DEFAULT_TRACK_STUDIO_PREFS: TrackStudioPreferences = {
  countInEnabled: true,
  recordedGuitarGain: 0.7,
  recordedBackingGain: 1.0,
  smartMetronomeVolume: 1.0,
  recorderSplitRatio: DEFAULT_RECORDER_SPLIT_RATIO,
  syncedTabZoom: DEFAULT_SYNCED_TAB_ZOOM,
  trackMixByJobId: {},
};

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function clampSyncedTabZoom(zoom: number): number {
  const clamped = clampFinite(
    zoom,
    MIN_SYNCED_TAB_ZOOM,
    MAX_SYNCED_TAB_ZOOM,
    DEFAULT_SYNCED_TAB_ZOOM,
  );
  return Math.round(clamped * 100) / 100;
}

export function clampRecorderSplitRatio(ratio: number): number {
  return clampFinite(
    ratio,
    MIN_RECORDER_SPLIT_RATIO,
    MAX_RECORDER_SPLIT_RATIO,
    DEFAULT_RECORDER_SPLIT_RATIO,
  );
}

export function normalizeTrackMixPreset(raw: unknown): TrackMixPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<TrackMixPreset>;
  const masterVolume = clampFinite(candidate.masterVolume, 0, 1.5, 1.0);
  const playbackRate =
    typeof candidate.playbackRate === 'number' && Number.isFinite(candidate.playbackRate)
      ? clampSongPlaybackRate(candidate.playbackRate)
      : undefined;
  const guitarMode =
    candidate.guitarMode === 'split' || candidate.guitarMode === 'combined'
      ? candidate.guitarMode
      : undefined;
  const stemVolumes: Record<string, number> = {};
  if (candidate.stemVolumes && typeof candidate.stemVolumes === 'object') {
    for (const [stemId, vol] of Object.entries(candidate.stemVolumes)) {
      if (typeof vol === 'number' && Number.isFinite(vol)) {
        stemVolumes[stemId] = Math.max(0, Math.min(1.5, vol));
      }
    }
  }
  return {
    masterVolume,
    ...(playbackRate !== undefined ? { playbackRate } : {}),
    ...(guitarMode ? { guitarMode } : {}),
    stemVolumes,
  };
}

export function normalizeTrackStudioPreferences(raw: unknown): TrackStudioPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_TRACK_STUDIO_PREFS, trackMixByJobId: {} };
  }
  const candidate = raw as Partial<TrackStudioPreferences>;
  const trackMixByJobId: Record<string, TrackMixPreset> = {};
  if (candidate.trackMixByJobId && typeof candidate.trackMixByJobId === 'object') {
    for (const [jobId, preset] of Object.entries(candidate.trackMixByJobId)) {
      const normalized = normalizeTrackMixPreset(preset);
      if (normalized) {
        trackMixByJobId[jobId] = normalized;
      }
    }
  }

  return {
    countInEnabled:
      typeof candidate.countInEnabled === 'boolean'
        ? candidate.countInEnabled
        : DEFAULT_TRACK_STUDIO_PREFS.countInEnabled,
    recordedGuitarGain: clampFinite(
      candidate.recordedGuitarGain,
      0,
      1.5,
      DEFAULT_TRACK_STUDIO_PREFS.recordedGuitarGain,
    ),
    recordedBackingGain: clampFinite(
      candidate.recordedBackingGain,
      0,
      1.5,
      DEFAULT_TRACK_STUDIO_PREFS.recordedBackingGain,
    ),
    smartMetronomeVolume: clampFinite(
      candidate.smartMetronomeVolume,
      0,
      2.0,
      DEFAULT_TRACK_STUDIO_PREFS.smartMetronomeVolume,
    ),
    recorderSplitRatio: clampFinite(
      candidate.recorderSplitRatio,
      MIN_RECORDER_SPLIT_RATIO,
      MAX_RECORDER_SPLIT_RATIO,
      DEFAULT_TRACK_STUDIO_PREFS.recorderSplitRatio,
    ),
    syncedTabZoom: clampSyncedTabZoom(candidate.syncedTabZoom ?? DEFAULT_SYNCED_TAB_ZOOM),
    trackMixByJobId,
  };
}
