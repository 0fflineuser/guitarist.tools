import type { CustomTabDocument } from '../tabBuilder';
import type { TabBar, TabTrack, TabTrackRole, UploadedTabSong } from '../tabModel';

export const DEFAULT_GUITAR_TUNING = 'E A D G B E (Standard)';
export const EXPORT_BRAND_DOMAIN = 'guitarist.tools';
export const EXPORT_BRAND_URL = 'https://guitarist.tools';

export interface TabPdfTrack {
  readonly name?: string;
  readonly role?: TabTrackRole;
  readonly bpm: number;
  readonly tuning?: string;
  readonly bars: readonly TabBar[];
  readonly rawAscii?: string;
  readonly notes?: readonly string[];
}

export interface TabPdfDocument {
  readonly title: string;
  readonly artist?: string;
  readonly subtitle?: string;
  readonly tuning?: string;
  readonly bpm?: number;
  readonly notes?: readonly string[];
  readonly tracks: readonly TabPdfTrack[];
}

const ROLE_LABELS: Readonly<Record<TabTrackRole, string>> = {
  rhythm: 'Rhythm Guitar',
  lead: 'Lead Guitar',
  solo: 'Solo Guitar',
  clean: 'Clean Guitar',
  custom: 'Guitar Tab',
};

/** Returns a human-readable track role label for PDF headers. */
export function formatTrackRoleLabel(role?: TabTrackRole): string {
  return role ? ROLE_LABELS[role] : 'Guitar Tab';
}

/** Converts a single `TabTrack` (from Tabs Studio or Session Runner) into a `TabPdfDocument`. */
export function tabTrackToPdfDocument(
  track: TabTrack,
  meta?: { title?: string; artist?: string; subtitle?: string; notes?: readonly string[] },
): TabPdfDocument {
  const title = meta?.title?.trim() || track.name.trim() || 'Untitled Guitar Tab';
  return {
    title,
    artist: meta?.artist?.trim() || undefined,
    subtitle: meta?.subtitle?.trim() || undefined,
    tuning: DEFAULT_GUITAR_TUNING,
    bpm: track.bpm,
    notes: meta?.notes,
    tracks: [
      {
        name: track.name,
        role: track.role,
        bpm: track.bpm,
        tuning: DEFAULT_GUITAR_TUNING,
        bars: track.bars,
        rawAscii: track.rawAscii,
      },
    ],
  };
}

/** Converts an entire multi-track `UploadedTabSong` into a single `TabPdfDocument`. */
export function uploadedSongToPdfDocument(song: UploadedTabSong): TabPdfDocument {
  return {
    title: song.title.trim() || 'Untitled Song',
    artist: song.artist.trim() || undefined,
    tuning: DEFAULT_GUITAR_TUNING,
    bpm: song.bpm,
    tracks: song.tracks.map((track) => ({
      name: track.name,
      role: track.role,
      bpm: track.bpm,
      tuning: DEFAULT_GUITAR_TUNING,
      bars: track.bars,
      rawAscii: track.rawAscii,
    })),
  };
}

/** Converts a Tab Builder `CustomTabDocument` into a `TabPdfDocument`. */
export function customTabToPdfDocument(doc: CustomTabDocument): TabPdfDocument {
  return {
    title: doc.title.trim() || 'Untitled Tab',
    artist: doc.artist.trim() || undefined,
    tuning: DEFAULT_GUITAR_TUNING,
    bpm: doc.bpm,
    tracks: [
      {
        name: doc.title.trim() || 'Guitar Tab',
        bpm: doc.bpm,
        tuning: DEFAULT_GUITAR_TUNING,
        bars: doc.bars,
      },
    ],
  };
}

/** Sanitizes song and optional track titles into a safe `.pdf` filename. */
export function buildPdfFilename(title: string, trackName?: string): string {
  const cleanTitle = title.trim();
  const cleanTrack = trackName?.trim() ?? '';
  const includeTrack =
    cleanTrack.length > 0 && cleanTrack.toLowerCase() !== cleanTitle.toLowerCase();
  const combined = includeTrack ? `${cleanTitle} - ${cleanTrack}` : cleanTitle || 'guitar-tab';
  const slug = combined
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 90);
  return `${slug || 'guitar-tab'}.pdf`;
}
