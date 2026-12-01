import type { BendIntervalId, BendMode, BendPrecisionId } from '../../domain/bending';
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
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { TrackJobRecord } from '../../tracks/types';
import styles from './BlockEditorModal.module.css';

interface WidgetConfigFieldsProps {
  readonly widget: ExerciseWidgetConfig;
  readonly extractedSongs: readonly TrackJobRecord[];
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

/** Renders widget-specific configuration controls inside `BlockEditorModal`. */
export function WidgetConfigFields({
  widget,
  extractedSongs,
  onChange,
}: WidgetConfigFieldsProps) {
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
    return (
      <fieldset className={styles.cagedBox}>
        <legend className={styles.cagedHeading}>Bend Intonation Widget</legend>
        <div className={styles.cagedCompactRow}>
          <label className={styles.cagedInlineField}>
            <span>Mode</span>
            <select
              value={widget.mode ?? 'regular'}
              onChange={(e) => onChange({ ...widget, mode: e.target.value as BendMode })}
            >
              <option value="regular">Regular Bends</option>
              <option value="unison">Unison Bends</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>Target Interval</span>
            <select
              value={widget.intervalId ?? 'full'}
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
            <span>Tolerance</span>
            <select
              value={widget.precision ?? 'standard'}
              onChange={(e) =>
                onChange({ ...widget, precision: e.target.value as BendPrecisionId })
              }
            >
              <option value="standard">Standard (±12¢)</option>
              <option value="studio">Studio (±7¢)</option>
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

  return (
    <fieldset className={styles.cagedBox}>
      <legend className={styles.cagedHeading}>Song Player Widget</legend>
      <div className={styles.cagedCompactRow}>
        <label className={styles.cagedInlineField}>
          <span>Extracted Song</span>
          <select
            value={widget.trackJobId ?? ''}
            onChange={(e) => {
              const id = e.target.value;
              const match = extractedSongs.find((job) => job.id === id);
              if (!match) {
                onChange({ ...widget, trackJobId: undefined });
                return;
              }
              const meta = getTrackDisplayMetadata(match);
              onChange({
                ...widget,
                trackJobId: match.id,
                songTitle: meta.title,
                artist: meta.artist ?? undefined,
              });
            }}
          >
            <option value="">
              {extractedSongs.length > 0 ? 'Choose extracted song…' : 'Open Songs tab to extract songs'}
            </option>
            {extractedSongs.map((job) => {
              const meta = getTrackDisplayMetadata(job);
              return (
                <option key={job.id} value={job.id}>
                  {meta.title}
                  {meta.artist ? ` — ${meta.artist}` : ''}
                </option>
              );
            })}
          </select>
        </label>

        <label className={styles.cagedInlineField}>
          <span>Song Title</span>
          <input
            type="text"
            value={widget.songTitle ?? ''}
            onChange={(e) => onChange({ ...widget, songTitle: e.target.value })}
            placeholder="e.g. The Trooper"
          />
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

        <label className={styles.cagedInlineField}>
          <span>Section (optional)</span>
          <input
            type="text"
            value={widget.sectionQuery ?? ''}
            onChange={(e) => {
              const nextSection = e.target.value;
              const trimmed = nextSection.trim();
              onChange({
                ...widget,
                sectionQuery: nextSection || undefined,
                autoLoop: trimmed ? (widget.autoLoop ?? true) : false,
                autoCountIn: trimmed ? (widget.autoCountIn ?? true) : widget.autoCountIn,
              });
            }}
            placeholder="e.g. Solo, Intro, Chorus"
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
