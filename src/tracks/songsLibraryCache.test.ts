import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearSongsLibraryCache,
  readSongsLibraryCache,
  writeSongsEngineSnapshot,
  writeSongsLibraryJobs,
} from './songsLibraryCache';
import type { TrackJobRecord } from './types';

const SAMPLE_JOB: TrackJobRecord = {
  id: 'job-abc',
  original_filename: 'supersonic.mp3',
  song_title: 'Supersonic',
  artist: 'Oasis',
  album: 'Definitely Maybe',
  mode: 'ensemble',
  output_format: 'wav',
  split_guitar: true,
  status: 'completed',
  progress: 100,
  stage_message: 'All stems extracted and ready to mix',
  duration_seconds: 269.2,
  created_at: '2026-12-01T16:00:00Z',
  updated_at: '2026-12-01T16:05:00Z',
  error_message: null,
  stems: [],
  has_artwork: true,
};

describe('songsLibraryCache', () => {
  beforeEach(() => {
    clearSongsLibraryCache();
  });

  it('should return an empty unloaded snapshot before any jobs are cached', () => {
    const snap = readSongsLibraryCache();

    expect(snap.jobs).toEqual([]);
    expect(snap.hasLoadedFromEngine).toBe(false);
    expect(snap.engineStatus).toBeNull();
  });

  it('should immediately return cached jobs and engine health after writing', () => {
    writeSongsLibraryJobs([SAMPLE_JOB]);
    writeSongsEngineSnapshot(null, { status: 'ok', accelerator: 'MPS · CoreML' });

    const snap = readSongsLibraryCache();

    expect(snap.jobs).toHaveLength(1);
    expect(snap.jobs[0]?.song_title).toBe('Supersonic');
    expect(snap.hasLoadedFromEngine).toBe(true);
    expect(snap.health?.accelerator).toBe('MPS · CoreML');
  });
});
