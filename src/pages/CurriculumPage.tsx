import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SongItem, SongStatus } from '../domain/types';
import { EXERCISE_MAP } from '../data/exercises';
import { MASTERY_STAGES } from '../data/stages';
import { SONG_LADDER } from '../data/songs';
import { formatScaleTitle } from '../domain/music';
import { getStageProgress } from '../domain/progress';
import { parseAsciiTabToBars } from '../domain/tabModel';
import { formatTuningSummary, type GuitarTuningConfig } from '../domain/tuning';
import { exportTabDocumentToPdf } from '../domain/pdf/exportTabPdf';
import type { TabPdfDocument, TabPdfTrack } from '../domain/pdf/types';
import { usePractice } from '../state/store';
import { Badge, Button, Card, ModalDialog, ProgressBar, SegmentedControl } from '../components/ui/Primitives';
import styles from './CurriculumPage.module.css';

const STATUS_OPTIONS: readonly { value: SongStatus; label: string }[] = [
  { value: 'not-started', label: 'Not Started' },
  { value: 'learning', label: 'Learning' },
  { value: 'mastered', label: 'Mastered' },
];

function buildSongProgressPdfDocument(
  song: SongItem,
  rhythmTab: string,
  soloTab: string,
  notes: string,
  guitarTuning: GuitarTuningConfig,
): TabPdfDocument {
  const tracks: TabPdfTrack[] = [];
  if (rhythmTab.trim()) {
    tracks.push({
      name: 'Rhythm Guitar',
      role: 'rhythm',
      bpm: song.rhythm.targetBpm,
      guitarTuning,
      bars: parseAsciiTabToBars(rhythmTab, guitarTuning),
      rawAscii: rhythmTab,
    });
  }
  if (soloTab.trim()) {
    tracks.push({
      name: 'Lead / Solo Guitar',
      role: 'solo',
      bpm: song.solo.targetBpm,
      guitarTuning,
      bars: parseAsciiTabToBars(soloTab, guitarTuning),
      rawAscii: soloTab,
    });
  }
  const noteLines = notes
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return {
    title: song.title,
    artist: song.artist,
    subtitle: `${song.tier} · ${formatScaleTitle(song.keyIndex, song.scaleType)}`,
    tuning: formatTuningSummary(guitarTuning),
    guitarTuning,
    bpm: song.bpm,
    notes: noteLines,
    tracks,
  };
}

export default function CurriculumPage() {
  const navigate = useNavigate();
  const {
    data,
    setActiveStage,
    graduateStage,
    setStageBlockOverride,
    setActiveSong,
    updateSongProgress,
  } = usePractice();

  const [tab, setTab] = useState<'stages' | 'songs'>('stages');
  const [trackFilter, setTrackFilter] = useState<'all' | 'metal' | 'blues'>('all');
  const [editingSong, setEditingSong] = useState<SongItem | null>(null);
  const [rhythmTabDraft, setRhythmTabDraft] = useState('');
  const [soloTabDraft, setSoloTabDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');

  const openSongWorkbench = (song: SongItem) => {
    const progress = data.songProgress[song.id];
    setEditingSong(song);
    setRhythmTabDraft(progress?.rhythmTab ?? '');
    setSoloTabDraft(progress?.soloTab ?? '');
    setNotesDraft(progress?.notes ?? '');
  };

  const saveSongWorkbench = () => {
    if (!editingSong) return;
    updateSongProgress(editingSong.id, {
      rhythmTab: rhythmTabDraft,
      soloTab: soloTabDraft,
      notes: notesDraft,
    });
    setEditingSong(null);
  };

  const filteredSongs = SONG_LADDER.filter((s) => trackFilter === 'all' || s.track === trackFilter);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>Metal &amp; Blues Advancement · Standard E</span>
          <h1 className={styles.title}>Focused Mastery Curriculum</h1>
          <p className={styles.subtitle}>
            Master at most 3 core techniques daily until hitting Graduation BPM, paired with a progressive song ladder
            from Breaking the Law &amp; Holy Diver to any Iron Maiden or Metallica song.
          </p>
        </div>

        <SegmentedControl
          ariaLabel="Curriculum section"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'stages', label: 'Mastery Stages (4)' },
            { value: 'songs', label: `Song Ladder (${SONG_LADDER.length})` },
          ]}
        />
      </header>

      {tab === 'stages' ? (
        <div className={styles.stageGrid}>
          {MASTERY_STAGES.map((stage) => {
            const isActive = data.activeStageId === stage.id;
            const isGraduated = data.graduatedStageIds.includes(stage.id);
            const summary = getStageProgress(stage, EXERCISE_MAP, data.bpmLogs);
            const warmup = EXERCISE_MAP.get(stage.warmupExerciseId);

            return (
              <Card key={stage.id} className={`${styles.stageCard} ${isActive ? styles.stageActive : ''}`}>
                <div className={styles.stageTop}>
                  <div>
                    <div className={styles.badges}>
                      <Badge tone={isActive ? 'accent' : isGraduated ? 'success' : 'neutral'}>
                        Stage {stage.stageNumber} {isActive ? '· Active' : isGraduated ? '· Graduated' : ''}
                      </Badge>
                      <Badge tone="neutral">{summary.completedCount}/3 techniques graduated</Badge>
                    </div>
                    <h2 className={styles.stageTitle}>{stage.title}</h2>
                    <p className={styles.stageDesc}>{stage.focusSummary}</p>
                  </div>

                  <div className={styles.stageActions}>
                    {!isActive && (
                      <Button variant="secondary" size="sm" onClick={() => setActiveStage(stage.id)}>
                        Set Active
                      </Button>
                    )}
                    {isActive && (
                      <Button variant="primary" size="sm" icon="play_arrow" onClick={() => navigate('/session/daily')}>
                        Run Stage
                      </Button>
                    )}
                    {isActive && stage.stageNumber < 4 && (
                      <Button variant="secondary" size="sm" icon="workspace_premium" onClick={() => graduateStage(stage.id)}>
                        Graduate →
                      </Button>
                    )}
                  </div>
                </div>

                {warmup && (
                  <div className={styles.exerciseRow}>
                    <div className={styles.exMain}>
                      <span className={styles.exRole}>Warm-up</span>
                      <div className={styles.exTitle}>{warmup.title}</div>
                      <div className={styles.exMeta}>{warmup.subtitle}</div>
                    </div>
                    <label className={styles.minInputWrap}>
                      <span>Min</span>
                      <input
                        type="number"
                        min={2}
                        max={45}
                        value={data.stageOverrides[warmup.id]?.durationMin ?? warmup.defaultDurationMin}
                        onChange={(e) =>
                          setStageBlockOverride(warmup.id, {
                            durationMin: Math.max(1, Number(e.target.value) || 10),
                          })
                        }
                      />
                    </label>
                  </div>
                )}

                <div className={styles.techStack}>
                  {summary.techniques.map((t, i) => (
                    <div key={t.exercise.id} className={styles.techBlock}>
                      <div className={styles.exerciseRow}>
                        <div className={styles.exMain}>
                          <span className={styles.exRole}>Technique {i + 1}</span>
                          <div className={styles.exTitle}>{t.exercise.title}</div>
                          <div className={styles.exMeta}>{t.exercise.graduationNote ?? t.exercise.subtitle}</div>
                        </div>
                        <label className={styles.minInputWrap}>
                          <span>Min</span>
                          <input
                            type="number"
                            min={2}
                            max={45}
                            value={data.stageOverrides[t.exercise.id]?.durationMin ?? t.exercise.defaultDurationMin}
                            onChange={(e) =>
                              setStageBlockOverride(t.exercise.id, {
                                durationMin: Math.max(1, Number(e.target.value) || 10),
                              })
                            }
                          />
                        </label>
                      </div>
                      <div className={styles.progressLine}>
                        <ProgressBar
                          percent={t.percent}
                          tone={t.isGraduated ? 'success' : 'accent'}
                          label={`${t.exercise.title} progress`}
                        />
                        <span className="mono-tabular">
                          {t.bestBpm || '—'} / {t.targetBpm} BPM
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className={styles.songPairing}>
                  <span className="material-symbols-outlined" aria-hidden="true">
                    music_note
                  </span>
                  <span>{stage.songPhaseLabel}</span>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <div className={styles.songsWrap}>
          <div className={styles.filterRow}>
            <SegmentedControl
              ariaLabel="Filter song ladder"
              value={trackFilter}
              onChange={setTrackFilter}
              options={[
                { value: 'all', label: 'All Songs' },
                { value: 'metal', label: 'Metal Ladder (14)' },
                { value: 'blues', label: 'Blues Milestones (4)' },
              ]}
            />
          </div>

          <div className={styles.songList}>
            {filteredSongs.map((song) => {
              const progress = data.songProgress[song.id] ?? {
                rhythmStatus: song.defaultRhythmStatus,
                soloStatus: song.defaultSoloStatus,
              };
              const isCurrent = data.activeSongId === song.id;
              const hasSavedTab = Boolean(progress.rhythmTab?.trim() || progress.soloTab?.trim());

              return (
                <Card key={song.id} className={`${styles.songCard} ${isCurrent ? styles.songCurrent : ''}`}>
                  <div className={styles.songTop}>
                    <div>
                      <div className={styles.badges}>
                        <Badge tone={song.track === 'metal' ? 'accent' : 'info'}>{song.tier}</Badge>
                        <Badge tone="neutral">
                          {song.bpm} BPM · {formatScaleTitle(song.keyIndex, song.scaleType)}
                        </Badge>
                        {isCurrent && <Badge tone="success">Active Daily Song</Badge>}
                        {hasSavedTab && <Badge tone="info">Tab Saved</Badge>}
                      </div>
                      <h2 className={styles.songTitle}>
                        {song.title} <span className={styles.songArtist}>— {song.artist}</span>
                      </h2>
                      <p className={styles.songFocus}>{song.rhythm.focus}</p>
                    </div>

                    <div className={styles.songControls}>
                      <Button
                        variant={isCurrent ? 'primary' : 'secondary'}
                        size="sm"
                        icon="play_arrow"
                        onClick={() => navigate(`/session/song/${song.id}/rhythm`)}
                      >
                        Rhythm
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="electric_bolt"
                        onClick={() => navigate(`/session/song/${song.id}/solo`)}
                      >
                        Solo
                      </Button>
                      <Button variant="ghost" size="sm" icon="description" onClick={() => openSongWorkbench(song)}>
                        Tabs &amp; Notes
                      </Button>
                      {hasSavedTab && (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="picture_as_pdf"
                          onClick={() =>
                            void exportTabDocumentToPdf(
                              buildSongProgressPdfDocument(
                                song,
                                progress.rhythmTab ?? '',
                                progress.soloTab ?? '',
                                progress.notes ?? '',
                                data.guitarTuning,
                              ),
                            )
                          }
                        >
                          Export PDF
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className={styles.songFooter}>
                    <div className={styles.statusSelectors}>
                      <label className={styles.statusField}>
                        <span>Rhythm</span>
                        <select
                          value={progress.rhythmStatus}
                          onChange={(e) =>
                            updateSongProgress(song.id, { rhythmStatus: e.target.value as SongStatus })
                          }
                        >
                          {STATUS_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className={styles.statusField}>
                        <span>Solo</span>
                        <select
                          value={progress.soloStatus}
                          onChange={(e) =>
                            updateSongProgress(song.id, { soloStatus: e.target.value as SongStatus })
                          }
                        >
                          {STATUS_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      {!isCurrent && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setActiveSong(song.id, 'rhythm')}
                        >
                          Set as Today&apos;s Song
                        </Button>
                      )}
                    </div>

                    <div className={styles.externalLinks}>
                      <a href={song.ugSearchUrl} target="_blank" rel="noopener noreferrer">
                        Ultimate Guitar ↗
                      </a>
                      <a href={song.songsterrSearchUrl} target="_blank" rel="noopener noreferrer">
                        Songsterr ↗
                      </a>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      <ModalDialog
        open={Boolean(editingSong)}
        title={editingSong ? `${editingSong.title} — Personal Tabs & Notes` : ''}
        onClose={() => setEditingSong(null)}
        footer={
          <>
            {editingSong && (
              <Button
                variant="secondary"
                icon="picture_as_pdf"
                disabled={!rhythmTabDraft.trim() && !soloTabDraft.trim()}
                title={
                  !rhythmTabDraft.trim() && !soloTabDraft.trim()
                    ? 'Paste a Rhythm or Solo ASCII tab above to enable PDF export'
                    : 'Export saved tabs and notes as PDF'
                }
                onClick={() =>
                  void exportTabDocumentToPdf(
                    buildSongProgressPdfDocument(
                      editingSong,
                      rhythmTabDraft,
                      soloTabDraft,
                      notesDraft,
                      data.guitarTuning,
                    ),
                  )
                }
              >
                Export PDF
              </Button>
            )}
            <Button variant="ghost" onClick={() => setEditingSong(null)}>
              Cancel
            </Button>
            <Button variant="primary" icon="save" onClick={saveSongWorkbench}>
              Save Tabs
            </Button>
          </>
        }
      >
        {editingSong && (
          <>
            <p className={styles.modalHint}>
              Paste ASCII tabs from{' '}
              <a href={editingSong.ugSearchUrl} target="_blank" rel="noopener noreferrer" className={styles.inlineLink}>
                Ultimate Guitar ↗
              </a>{' '}
              or{' '}
              <a
                href={editingSong.songsterrSearchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.inlineLink}
              >
                Songsterr ↗
              </a>
              . Saved privately in your browser and included in JSON backups.
            </p>

            <label className={styles.fieldGroup}>
              <span className={styles.fieldLabel}>Rhythm Section Tab (Target {editingSong.rhythm.targetBpm} BPM)</span>
              <textarea
                rows={7}
                className={styles.monoTextarea}
                value={rhythmTabDraft}
                onChange={(e) => setRhythmTabDraft(e.target.value)}
                placeholder="Paste rhythm section ASCII tab..."
              />
            </label>

            <label className={styles.fieldGroup}>
              <span className={styles.fieldLabel}>Solo Section Tab (Target {editingSong.solo.targetBpm} BPM)</span>
              <textarea
                rows={7}
                className={styles.monoTextarea}
                value={soloTabDraft}
                onChange={(e) => setSoloTabDraft(e.target.value)}
                placeholder="Paste solo section ASCII tab..."
              />
            </label>

            <label className={styles.fieldGroup}>
              <span className={styles.fieldLabel}>Personal Practice Notes</span>
              <textarea
                rows={3}
                className={styles.notesTextarea}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Tone settings, trouble bars, fingerings..."
              />
            </label>
          </>
        )}
      </ModalDialog>
    </div>
  );
}
