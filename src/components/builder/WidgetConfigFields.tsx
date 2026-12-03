import { useMemo } from 'react';
import {
  getAvailableBendNoteOptions,
  type BendIntervalId,
  type BendMode,
  type BendOrderMode,
  type BendPrecisionId,
  type BendStringFilter,
} from '../../domain/bending';
import { LEGATO_DRILLS, type LegatoDrillId } from '../../domain/legato';
import { NOTES, SCALE_DEFINITIONS } from '../../domain/music';
import { RHYTHM_PATTERNS, type RhythmPatternId } from '../../domain/rhythm';
import type { ExerciseWidgetConfig } from '../../domain/routineWidgets';
import {
  clampSongPlaybackRate,
  DEFAULT_SONG_PLAYBACK_RATE,
  MAX_SONG_PLAYBACK_RATE,
  MIN_SONG_PLAYBACK_RATE,
} from '../../domain/trackStudioPrefs';
import type { ScaleType } from '../../domain/types';
import { STANDARD_SONG_SECTION_OPTIONS } from '../../tracks/songSectionMath';
import {
  collectSongSectionOptions,
  normalizeSongTokens,
  type SyncedTabCandidate,
} from '../../tracks/tabSyncMath';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { TrackJobRecord } from '../../tracks/types';
import styles from './BlockEditorModal.module.css';

interface WidgetConfigFieldsProps {
  readonly widget: ExerciseWidgetConfig;
  readonly extractedSongs: readonly TrackJobRecord[];
  readonly tabCandidates?: readonly SyncedTabCandidate[];
  readonly onChange: (next: ExerciseWidgetConfig) => void;
}

const STRING_OPTIONS = [
  { value: 0, label: 'String 1 (high e)' },
  { value: 1, label: 'String 2 (B)' },
  { value: 2, label: 'String 3 (G)' },
  { value: 3, label: 'String 4 (D)' },
  { value: 4, label: 'String 5 (A)' },
  { value: 5, label: 'String 6 (low E)' },
] as const;

const EMPTY_TAB_CANDIDATES: readonly SyncedTabCandidate[] = [];

/** Renders widget-specific configuration controls inside `BlockEditorModal`. */
export function WidgetConfigFields({
  widget,
  extractedSongs,
  tabCandidates = EMPTY_TAB_CANDIDATES,
  onChange,
}: WidgetConfigFieldsProps) {
  const selectedSongTitle = widget.type === 'song' ? widget.songTitle ?? '' : '';
  const selectedSongArtist = widget.type === 'song' ? widget.artist ?? '' : '';
  const selectedJob =
    widget.type === 'song' && widget.trackJobId
      ? extractedSongs.find((job) => job.id === widget.trackJobId)
      : undefined;

  // Unique tab-only songs (not already represented in extractedSongs) for convenient selection
  const tabOnlySongs = useMemo(() => {
    const extractedNorms = new Set(
      extractedSongs.map((job) => normalizeSongTokens(getTrackDisplayMetadata(job).title).join(' ')),
    );
    const seen = new Set<string>();
    const out: Array<{ key: string; title: string; artist: string }> = [];
    for (const cand of tabCandidates) {
      const norm = normalizeSongTokens(cand.title).join(' ');
      if (!norm || extractedNorms.has(norm) || seen.has(norm)) continue;
      seen.add(norm);
      out.push({ key: `tab:${cand.songId}`, title: cand.title, artist: cand.artist });
    }
    return out;
  }, [extractedSongs, tabCandidates]);

  const tabSectionsForSelectedSong = useMemo(() => {
    if (widget.type !== 'song') return [];
    const lookupTitle = selectedJob
      ? `${getTrackDisplayMetadata(selectedJob).title} ${selectedJob.original_filename}`
      : selectedSongTitle;
    const lookupArtist = selectedJob
      ? getTrackDisplayMetadata(selectedJob).artist ?? selectedSongArtist
      : selectedSongArtist;
    return collectSongSectionOptions(lookupTitle, lookupArtist, tabCandidates);
  }, [widget.type, selectedJob, selectedSongTitle, selectedSongArtist, tabCandidates]);

  if (widget.type === 'timer') return null;

  if (widget.type === 'caged') {
    return (
      <fieldset className={styles.cagedBox}>
        <legend className={styles.cagedHeading}>CAGED &amp; Scale Heatmap Widget</legend>
        <div className={styles.cagedCompactRow}>
          <label className={styles.cagedInlineField}>
            <span>Mode</span>
            <select
              value={widget.drillMode ?? 'shapes'}
              onChange={(e) =>
                onChange({ ...widget, drillMode: e.target.value as 'shapes' | 'heatmap' })
              }
            >
              <option value="heatmap">Scale Heatmap</option>
              <option value="shapes">5-Shape CAGED Stepper</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>Key</span>
            <select
              value={widget.keyIndex ?? 4}
              onChange={(e) => onChange({ ...widget, keyIndex: Number(e.target.value) })}
            >
              {NOTES.map((n, idx) => (
                <option key={n} value={idx}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>Scale</span>
            <select
              value={widget.scaleType ?? 'minor-pentatonic'}
              onChange={(e) => onChange({ ...widget, scaleType: e.target.value as ScaleType })}
            >
              {(Object.keys(SCALE_DEFINITIONS) as ScaleType[]).map((key) => (
                <option key={key} value={key}>
                  {SCALE_DEFINITIONS[key].label}
                </option>
              ))}
            </select>
          </label>

          <div className={styles.checkRow}>
            <label className={styles.checkLabel}>
              <input
                type="checkbox"
                checked={widget.showPentatonic ?? true}
                onChange={(e) => onChange({ ...widget, showPentatonic: e.target.checked })}
              />
              Pentatonic
            </label>
            <label className={styles.checkLabel}>
              <input
                type="checkbox"
                checked={widget.showChord ?? false}
                onChange={(e) => onChange({ ...widget, showChord: e.target.checked })}
              />
              Triads
            </label>
            <label className={styles.checkLabel}>
              <input
                type="checkbox"
                checked={widget.showBluesNote ?? false}
                onChange={(e) => onChange({ ...widget, showBluesNote: e.target.checked })}
              />
              b5 Blue Note
            </label>
          </div>
        </div>
      </fieldset>
    );
  }

  if (widget.type === 'gallop') {
    return (
      <fieldset className={styles.cagedBox}>
        <legend className={styles.cagedHeading}>Gallop &amp; Rhythm Sync Widget</legend>
        <div className={styles.cagedCompactRow}>
          <label className={styles.cagedInlineField}>
            <span>Rhythm Pattern</span>
            <select
              value={widget.patternId}
              onChange={(e) =>
                onChange({ ...widget, patternId: e.target.value as RhythmPatternId })
              }
            >
              {RHYTHM_PATTERNS.map((pat) => (
                <option key={pat.id} value={pat.id}>
                  {pat.title}
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>
    );
  }

  if (widget.type === 'bending') {
    const bendMode: BendMode = widget.mode ?? 'regular';
    const bendInterval: BendIntervalId | 'mix' = widget.intervalId ?? 'full';
    const bendString: BendStringFilter =
      bendMode === 'unison' && widget.stringFilter === 0 ? 'all' : (widget.stringFilter ?? 'all');
    const noteOptions = getAvailableBendNoteOptions({
      mode: bendMode,
      intervalId: bendInterval,
      stringFilter: bendString,
    });

    return (
      <fieldset className={styles.cagedBox}>
        <legend className={styles.cagedHeading}>Bend Intonation Widget</legend>
        <div className={styles.cagedCompactRow}>
          <label className={styles.cagedInlineField}>
            <span>Mode</span>
            <select
              value={bendMode}
              onChange={(e) => {
                const nextMode = e.target.value as BendMode;
                onChange({
                  ...widget,
                  mode: nextMode,
                  stringFilter: nextMode === 'unison' && bendString === 0 ? 'all' : bendString,
                });
              }}
            >
              <option value="regular">Regular Bends</option>
              <option value="unison">Unison Bends</option>
              <option value="curve">Bend Curve Tracking</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>Target Interval</span>
            <select
              value={bendInterval}
              onChange={(e) =>
                onChange({ ...widget, intervalId: e.target.value as BendIntervalId | 'mix' })
              }
            >
              <option value="quarter">¼-step</option>
              <option value="half">½-step</option>
              <option value="full">Full step</option>
              <option value="one-half">1½-step</option>
              <option value="two-step">2-step</option>
              <option value="mix">Mixed</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>String</span>
            <select
              value={String(bendString)}
              onChange={(e) => {
                const raw = e.target.value;
                const parsed: BendStringFilter =
                  raw === 'all' ? 'all' : (Number(raw) as 0 | 1 | 2 | 3);
                onChange({ ...widget, stringFilter: parsed });
              }}
            >
              <option value="all">All Strings</option>
              {bendMode !== 'unison' && <option value="0">String 1 (high e)</option>}
              <option value="1">String 2 (B)</option>
              <option value="2">String 3 (G)</option>
              <option value="3">String 4 (D)</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>Tolerance</span>
            <select
              value={widget.precision ?? 'standard'}
              onChange={(e) =>
                onChange({ ...widget, precision: e.target.value as BendPrecisionId })
              }
            >
              <option value="standard">Standard (±15¢)</option>
              <option value="studio">Studio (±8¢)</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>Next Bend Order</span>
            <select
              value={widget.orderMode ?? 'random'}
              onChange={(e) => onChange({ ...widget, orderMode: e.target.value as BendOrderMode })}
            >
              <option value="random">Random in Range</option>
              <option value="sequential">Sequential (Start → End)</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>Start Note</span>
            <select
              value={typeof widget.startMidi === 'number' ? String(widget.startMidi) : ''}
              onChange={(e) =>
                onChange({
                  ...widget,
                  startMidi: e.target.value ? Number(e.target.value) : null,
                })
              }
            >
              <option value="">Any (Lowest playable)</option>
              {noteOptions.map((opt) => (
                <option key={opt.midi} value={opt.midi}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>End Note</span>
            <select
              value={typeof widget.endMidi === 'number' ? String(widget.endMidi) : ''}
              onChange={(e) =>
                onChange({
                  ...widget,
                  endMidi: e.target.value ? Number(e.target.value) : null,
                })
              }
            >
              <option value="">Any (Highest playable)</option>
              {noteOptions.map((opt) => (
                <option key={opt.midi} value={opt.midi}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>
    );
  }

  if (widget.type === 'legato') {
    return (
      <fieldset className={styles.cagedBox}>
        <legend className={styles.cagedHeading}>Legato Practice Widget</legend>
        <div className={styles.cagedCompactRow}>
          <label className={styles.cagedInlineField}>
            <span>Pattern</span>
            <select
              value={widget.drillId ?? 'hammer-climb'}
              onChange={(e) => onChange({ ...widget, drillId: e.target.value as LegatoDrillId })}
            >
              {LEGATO_DRILLS.map((drill) => (
                <option key={drill.id} value={drill.id}>
                  {drill.name}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>Base Fret</span>
            <select
              value={widget.baseFret ?? 7}
              onChange={(e) => onChange({ ...widget, baseFret: Number(e.target.value) })}
            >
              {[5, 7, 9, 12].map((fret) => (
                <option key={fret} value={fret}>
                  Fret {fret}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>String</span>
            <select
              value={widget.stringIndex ?? 2}
              onChange={(e) => onChange({ ...widget, stringIndex: Number(e.target.value) })}
            >
              {STRING_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>
    );
  }

  const rate = clampSongPlaybackRate(widget.playbackRate ?? DEFAULT_SONG_PLAYBACK_RATE);
  const speedPct = Math.round(rate * 100);
  const hasSelectedSong = Boolean(widget.trackJobId || widget.songTitle?.trim());
  const activeSongSelectValue = widget.trackJobId
    ? `job:${widget.trackJobId}`
    : tabOnlySongs.find(
          (s) => normalizeSongTokens(s.title).join(' ') === normalizeSongTokens(widget.songTitle ?? '').join(' '),
        )?.key ?? '';
  const availableSections =
    tabSectionsForSelectedSong.length > 0
      ? tabSectionsForSelectedSong
      : hasSelectedSong
        ? STANDARD_SONG_SECTION_OPTIONS
        : [];
  const currentSection = widget.sectionQuery?.trim() ?? '';
  const hasCurrentInOptions =
    !currentSection ||
    availableSections.some((opt) => opt.value.toLowerCase() === currentSection.toLowerCase());
  const matchedOptionValue =
    availableSections.find((opt) => opt.value.toLowerCase() === currentSection.toLowerCase())?.value ??
    currentSection;

  const handleSelectSong = (rawValue: string) => {
    if (!rawValue) {
      onChange({
        ...widget,
        trackJobId: undefined,
        songTitle: undefined,
        artist: undefined,
        sectionQuery: undefined,
        autoLoop: false,
      });
      return;
    }

    let nextTrackJobId: string | undefined;
    let nextTitle = '';
    let nextArtist: string | undefined;
    let lookupTitle = '';

    if (rawValue.startsWith('job:')) {
      const id = rawValue.slice(4);
      const match = extractedSongs.find((job) => job.id === id);
      if (!match) return;
      const meta = getTrackDisplayMetadata(match);
      nextTrackJobId = match.id;
      nextTitle = meta.title;
      nextArtist = meta.artist ?? undefined;
      lookupTitle = `${meta.title} ${match.original_filename}`;
    } else if (rawValue.startsWith('tab:')) {
      const tabSong = tabOnlySongs.find((s) => s.key === rawValue);
      if (!tabSong) return;
      nextTitle = tabSong.title;
      nextArtist = tabSong.artist || undefined;
      lookupTitle = tabSong.title;
    }

    const nextSections = collectSongSectionOptions(lookupTitle, nextArtist ?? '', tabCandidates);
    const keepSection =
      currentSection &&
      (nextSections.length > 0 ? nextSections : STANDARD_SONG_SECTION_OPTIONS).some(
        (s) => s.value.toLowerCase() === currentSection.toLowerCase(),
      );

    onChange({
      ...widget,
      trackJobId: nextTrackJobId,
      songTitle: nextTitle,
      artist: nextArtist,
      sectionQuery: keepSection ? widget.sectionQuery : undefined,
      autoLoop: keepSection ? Boolean(widget.autoLoop) : false,
    });
  };

  return (
    <fieldset className={styles.cagedBox}>
      <legend className={styles.cagedHeading}>Song Player Widget</legend>
      <div className={styles.cagedCompactRow}>
        <label className={styles.cagedInlineField}>
          <span>Song</span>
          <select
            value={activeSongSelectValue}
            onChange={(e) => handleSelectSong(e.target.value)}
          >
            <option value="">
              {extractedSongs.length > 0 || tabOnlySongs.length > 0
                ? 'Choose a song…'
                : 'Open Songs or Tabs to add songs'}
            </option>
            {extractedSongs.length > 0 && (
              <optgroup label="Extracted Songs (Multi-Track Audio)">
                {extractedSongs.map((job) => {
                  const meta = getTrackDisplayMetadata(job);
                  return (
                    <option key={job.id} value={`job:${job.id}`}>
                      {meta.title}
                      {meta.artist ? ` — ${meta.artist}` : ''}
                    </option>
                  );
                })}
              </optgroup>
            )}
            {tabOnlySongs.length > 0 && (
              <optgroup label="From Your Tabs Library">
                {tabOnlySongs.map((song) => (
                  <option key={song.key} value={song.key}>
                    {song.title}
                    {song.artist ? ` — ${song.artist}` : ''}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>

        <label className={styles.cagedInlineField}>
          <span>Song Part</span>
          <select
            value={matchedOptionValue}
            disabled={!hasSelectedSong}
            onChange={(e) => {
              const nextSection = e.target.value;
              onChange({
                ...widget,
                sectionQuery: nextSection || undefined,
                autoLoop: nextSection ? true : false,
                autoCountIn: nextSection ? true : widget.autoCountIn,
              });
            }}
          >
            <option value="">
              {hasSelectedSong ? 'Full Song (No Section Loop)' : 'Select a song first…'}
            </option>
            {tabSectionsForSelectedSong.length > 0 ? (
              <optgroup label="Loaded from Song Tab">
                {tabSectionsForSelectedSong.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </optgroup>
            ) : hasSelectedSong ? (
              <optgroup label="Estimated Song Parts">
                {STANDARD_SONG_SECTION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {!hasCurrentInOptions && currentSection && (
              <option value={currentSection}>{currentSection}</option>
            )}
          </select>
        </label>

        <label className={styles.cagedInlineField}>
          <span>Speed ({speedPct}%)</span>
          <input
            type="range"
            min={Math.round(MIN_SONG_PLAYBACK_RATE * 100)}
            max={Math.round(MAX_SONG_PLAYBACK_RATE * 100)}
            step={1}
            value={speedPct}
            onChange={(e) =>
              onChange({ ...widget, playbackRate: clampSongPlaybackRate(Number(e.target.value) / 100) })
            }
          />
        </label>

        <div className={styles.checkRow}>
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={Boolean(widget.autoLoop)}
              onChange={(e) => onChange({ ...widget, autoLoop: e.target.checked })}
            />
            Auto-Loop Section
          </label>
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={Boolean(widget.autoCountIn)}
              onChange={(e) => onChange({ ...widget, autoCountIn: e.target.checked })}
            />
            Enable Count-In
          </label>
        </div>
      </div>
    </fieldset>
  );
}
