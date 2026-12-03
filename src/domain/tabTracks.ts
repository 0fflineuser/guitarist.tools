import { createEmptyBar, createUid, type CustomTabDocument, type TabEditorTrack } from './tabBuilder';
import type { TabBar, TabTrackRole } from './tabModel';
import { DEFAULT_GUITAR_TUNING_CONFIG, type GuitarTuningConfig } from './tuning';

/** Returns the normalized track list for any document (single-track docs expose one virtual track). */
export function getDocumentTracks(doc: CustomTabDocument): TabEditorTrack[] {
  if (doc.tracks && doc.tracks.length > 0) {
    return doc.tracks;
  }
  return [
    {
      id: doc.activeTrackId ?? 'track-main',
      name: doc.trackName || (doc.role === 'lead' ? 'Lead Guitar' : doc.role === 'solo' ? 'Guitar Solo' : 'Guitar 1'),
      role: doc.role ?? 'rhythm',
      tuning: doc.tuning,
      bars: doc.bars,
      volume: 1,
      capo: doc.capo,
      autoLetRing: doc.autoLetRing,
    },
  ];
}

/** Returns the active track of a document. */
export function getActiveDocumentTrack(doc: CustomTabDocument): TabEditorTrack {
  const tracks = getDocumentTracks(doc);
  return tracks.find((t) => t.id === doc.activeTrackId) ?? tracks[0]!;
}

/** Switches the active track while keeping top-level `bars` & `tuning` backward-compatible. */
export function selectActiveTrack(doc: CustomTabDocument, trackId: string): CustomTabDocument {
  const tracks = getDocumentTracks(doc);
  const target = tracks.find((t) => t.id === trackId) ?? tracks[0]!;
  return {
    ...doc,
    tracks,
    activeTrackId: target.id,
    bars: target.bars,
    tuning: target.tuning ?? doc.tuning,
    role: target.role,
    trackName: target.name,
    capo: target.capo,
    autoLetRing: target.autoLetRing,
  };
}

/** Updates bars on the active track and mirrors them onto `doc.bars`. */
export function updateActiveTrackBars(doc: CustomTabDocument, nextBars: TabBar[]): CustomTabDocument {
  const tracks = getDocumentTracks(doc);
  const active = getActiveDocumentTrack(doc);
  const nextTracks = tracks.map((t) => (t.id === active.id ? { ...t, bars: nextBars } : t));
  return {
    ...doc,
    bars: nextBars,
    ...(doc.tracks && doc.tracks.length > 0 ? { tracks: nextTracks, activeTrackId: active.id } : {}),
  };
}

/** Updates tuning on the active track and mirrors it onto `doc.tuning`. */
export function updateActiveTrackTuning(
  doc: CustomTabDocument,
  nextTuning: GuitarTuningConfig,
  nextBars: TabBar[],
): CustomTabDocument {
  const tracks = getDocumentTracks(doc);
  const active = getActiveDocumentTrack(doc);
  const nextTracks = tracks.map((t) =>
    t.id === active.id ? { ...t, tuning: nextTuning, bars: nextBars } : t,
  );
  return {
    ...doc,
    tuning: nextTuning,
    bars: nextBars,
    ...(doc.tracks && doc.tracks.length > 0 ? { tracks: nextTracks, activeTrackId: active.id } : {}),
  };
}

/** Adds a new synchronized blank track matching the current bar count & time signatures. */
export function addTrackToDocument(
  doc: CustomTabDocument,
  name: string,
  role: TabTrackRole = 'lead',
): CustomTabDocument {
  const existing = getDocumentTracks(doc);
  const refBars = existing[0]?.bars ?? doc.bars;
  const freshBars = refBars.map((b, idx) =>
    createEmptyBar(idx, b.beats ?? 4, b.stepsPerBar, {
      section: b.section,
      bpm: b.bpm,
    }),
  );
  const newTrack: TabEditorTrack = {
    id: createUid('trk'),
    name: name.trim() || `Guitar ${existing.length + 1}`,
    role,
    tuning: doc.tuning ?? DEFAULT_GUITAR_TUNING_CONFIG,
    bars: freshBars.length > 0 ? freshBars : [createEmptyBar(0, 4, 16)],
    volume: 0.9,
  };
  const nextTracks = [...existing, newTrack];
  return {
    ...doc,
    tracks: nextTracks,
    activeTrackId: newTrack.id,
    bars: newTrack.bars,
    tuning: newTrack.tuning,
    role: newTrack.role,
    trackName: newTrack.name,
  };
}

/** Updates mute / solo / name / volume / capo / autoLetRing on any track in the document. */
export function updateTrackProps(
  doc: CustomTabDocument,
  trackId: string,
  patch: Partial<Pick<TabEditorTrack, 'name' | 'muted' | 'solo' | 'volume' | 'role' | 'capo' | 'autoLetRing'>>,
): CustomTabDocument {
  const tracks = getDocumentTracks(doc);
  const nextTracks = tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t));
  const active = nextTracks.find((t) => t.id === (doc.activeTrackId ?? tracks[0]!.id)) ?? nextTracks[0]!;
  return {
    ...doc,
    tracks: nextTracks,
    activeTrackId: active.id,
    trackName: active.name,
    role: active.role,
    capo: active.capo,
    autoLetRing: active.autoLetRing,
  };
}

/** Deletes a track (always keeping at least 1 track). */
export function removeTrackFromDocument(doc: CustomTabDocument, trackId: string): CustomTabDocument {
  const tracks = getDocumentTracks(doc);
  if (tracks.length <= 1) return doc;
  const remaining = tracks.filter((t) => t.id !== trackId);
  const nextActive = remaining.find((t) => t.id === doc.activeTrackId) ?? remaining[0]!;
  return {
    ...doc,
    tracks: remaining,
    activeTrackId: nextActive.id,
    bars: nextActive.bars,
    tuning: nextActive.tuning ?? doc.tuning,
    trackName: nextActive.name,
    role: nextActive.role,
  };
}
