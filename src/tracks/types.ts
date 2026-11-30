export type SeparationMode = 'ensemble' | 'fast_6stem' | 'ultra_roformer';
export type OutputFormat = 'wav' | 'mp3';

export type JobStatus =
  | 'queued'
  | 'extracting_audio'
  | 'separating_vocals'
  | 'separating_instruments'
  | 'splitting_guitar'
  | 'encoding_stems'
  | 'completed'
  | 'failed';

export interface StemMetadata {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly filename: string;
  readonly format: OutputFormat;
  readonly size_bytes: number;
  readonly is_experimental: boolean;
  readonly is_sub_stem: boolean;
  readonly parent_stem: string | null;
}

export interface TrackJobRecord {
  readonly id: string;
  readonly original_filename: string;
  readonly mode: SeparationMode;
  readonly output_format: OutputFormat;
  readonly split_guitar: boolean;
  readonly status: JobStatus;
  readonly progress: number;
  readonly stage_message: string;
  readonly duration_seconds: number | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly error_message: string | null;
  readonly stems: readonly StemMetadata[];
}

export interface TrackUploadOptions {
  readonly mode: SeparationMode;
  readonly outputFormat: OutputFormat;
  readonly splitGuitar: boolean;
}

export interface TrackMixState {
  readonly volume: number;
  readonly isMuted: boolean;
  readonly isSolo: boolean;
}

export type GuitarMixMode = 'split' | 'combined';

export interface TracksEngineStatus {
  readonly running: boolean;
  readonly apiUrl: string | null;
  readonly pythonReady: boolean;
  readonly ffmpegReady: boolean;
  readonly pythonPath: string | null;
  readonly engineDir: string | null;
  readonly storageDir: string;
  readonly modelsCacheDir: string;
  readonly isSettingUp: boolean;
  readonly error: string | null;
}

export interface TracksHealthInfo {
  readonly status: string;
  readonly accelerator?: string;
  readonly storage_dir?: string;
  readonly models_cache_dir?: string;
}
