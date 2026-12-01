import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { Workout, WorkoutBlock } from '../domain/types';
import { getRoutinePlayStats, getWorkoutExactDurationMin } from '../domain/routineStats';
import {
  createBlockFromPresetId,
  createWidgetBlock,
  formatWidgetSummary,
  getWidgetBadgeLabel,
  resolveBlockWidget,
  type ExerciseWidgetConfig,
  type HighLevelExercisePreset,
} from '../domain/routineWidgets';
import { usePractice } from '../state/store';
import { getTrackDisplayMetadata } from '../tracks/trackMetadata';
import { useAvailableSongs } from '../tracks/useAvailableSongs';
import { Badge, Button, Card, ModalDialog } from '../components/ui/Primitives';
import { BlockEditorModal } from '../components/builder/BlockEditorModal';
import { ExerciseLibraryPalette } from '../components/builder/ExerciseLibraryPalette';
import {
  InlineVoiceBuilderBar,
  type LiveRoutinePatch,
} from '../components/builder/InlineVoiceBuilderBar';
import { useBuilderPointerDrag } from '../components/builder/useBuilderPointerDrag';
import styles from './WorkoutsPage.module.css';

const DEFAULT_NEW_ROUTINE_NAME = 'New Practice Routine';

function createBlankRoutine(): Workout {
  return {
    id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name: DEFAULT_NEW_ROUTINE_NAME,
    description: 'Custom widget practice routine',
    source: 'custom',
    isPinned: true,
    blocks: [],
    updatedAt: new Date().toISOString(),
  };
}

export default function WorkoutsPage() {
  const {
    data,
    upsertCustomWorkout,
    deleteCustomWorkout,
    setActiveTodayWorkout,
  } = usePractice();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { extractedJobs, songOptions, isLoading: isLoadingSongs } = useAvailableSongs(true);

  const requestedId = searchParams.get('id');
  const [selectedId, setSelectedId] = useState<string>(
    () => requestedId || data.activeTodayWorkoutId || data.customWorkouts[0]?.id || '',
  );
  const [editingBlock, setEditingBlock] = useState<WorkoutBlock | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const dropZoneRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const handledNewParamRef = useRef(false);

  const handleCreateNewRoutine = useCallback(() => {
    const fresh = createBlankRoutine();
    upsertCustomWorkout(fresh);
    setSelectedId(fresh.id);
    setLiveAnnouncement('Created new practice routine.');
  }, [upsertCustomWorkout]);

  // Honor /workouts?new=1 from Today by immediately creating a fresh routine on canvas
  useEffect(() => {
    if (searchParams.get('new') !== '1' || handledNewParamRef.current) return;
    handledNewParamRef.current = true;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('new');
    setSearchParams(nextParams, { replace: true });
    window.queueMicrotask(() => {
      handleCreateNewRoutine();
    });
  }, [handleCreateNewRoutine, searchParams, setSearchParams]);

  const selectedWorkout =
    data.customWorkouts.find((w) => w.id === selectedId) ?? data.customWorkouts[0] ?? null;

  const persistDraft = (next: Workout) => {
    upsertCustomWorkout(next);
  };

  const handleApplyLivePatch = (patch: LiveRoutinePatch) => {
    if (!selectedWorkout) return;
    const nextName = patch.name.trim() || selectedWorkout.name;
    persistDraft({
      ...selectedWorkout,
      name: nextName,
      description: patch.description || selectedWorkout.description,
      source: 'voice',
      voiceTranscript: patch.voiceTranscript,
      blocks: patch.blocks,
    });
  };

  const handleConfirmDeleteWorkout = () => {
    if (!selectedWorkout) return;
    deleteCustomWorkout(selectedWorkout.id);
    const remaining = data.customWorkouts.filter((w) => w.id !== selectedWorkout.id);
    setSelectedId(remaining[0]?.id ?? '');
    setConfirmDeleteOpen(false);
  };

  const insertBlock = (block: WorkoutBlock, atIndex?: number) => {
    if (!selectedWorkout) return;
    const blocks = [...selectedWorkout.blocks];
    if (atIndex !== undefined && atIndex >= 0 && atIndex <= blocks.length) {
      blocks.splice(atIndex, 0, block);
    } else {
      blocks.push(block);
    }
    persistDraft({ ...selectedWorkout, blocks });
  };

  const handleAddPreset = (preset: HighLevelExercisePreset, atIndex?: number) => {
    const block = createBlockFromPresetId(preset.id);
    if (block) insertBlock(block, atIndex);
  };

  const handleAddSongWidget = (
    widget: ExerciseWidgetConfig,
    title: string,
    durationMin: number,
    atIndex?: number,
  ) => {
    insertBlock(createWidgetBlock(widget, { title, durationMin }), atIndex);
  };

  const moveBlock = (from: number, to: number) => {
    if (!selectedWorkout) return;
    if (to < 0 || to >= selectedWorkout.blocks.length || from === to) return;
    const blocks = [...selectedWorkout.blocks];
    const [moved] = blocks.splice(from, 1);
    if (moved) blocks.splice(to, 0, moved);
    persistDraft({ ...selectedWorkout, blocks });
  };

  const removeBlock = (blockId: string) => {
    if (!selectedWorkout) return;
    persistDraft({
      ...selectedWorkout,
      blocks: selectedWorkout.blocks.filter((b) => b.id !== blockId),
    });
  };

  const updateBlock = (updated: WorkoutBlock) => {
    if (!selectedWorkout) return;
    persistDraft({
      ...selectedWorkout,
      blocks: selectedWorkout.blocks.map((b) => (b.id === updated.id ? updated : b)),
    });
  };

  const { activeDrag, startPointerDrag } = useBuilderPointerDrag({
    dropZoneRef,
    listRef,
    blockCount: selectedWorkout?.blocks.length ?? 0,
    onDropPreset: (presetId, idx) => {
      const block = createBlockFromPresetId(presetId);
      if (block) insertBlock(block, idx);
    },
    onDropExtractedSong: (jobId, idx) => {
      const job = extractedJobs.find((j) => j.id === jobId);
      if (!job) return;
      const meta = getTrackDisplayMetadata(job);
      handleAddSongWidget(
        {
          type: 'song',
          trackJobId: job.id,
          songTitle: meta.title,
          artist: meta.artist ?? undefined,
          playbackRate: 1.0,
        },
        meta.title,
        15,
        idx,
      );
    },
    onReorderBlock: moveBlock,
    onAnnounce: setLiveAnnouncement,
  });

  const activeStats = selectedWorkout
    ? getRoutinePlayStats(selectedWorkout.id, data.sessions)
    : null;
  const activeExactMin = selectedWorkout ? getWorkoutExactDurationMin(selectedWorkout) : 0;
  const isSelectedToday = Boolean(
    selectedWorkout && data.activeTodayWorkoutId === selectedWorkout.id,
  );
  const blockCount = selectedWorkout?.blocks.length ?? 0;

  return (
    <div className={styles.page}>
      <span className="sr-only" role="status" aria-live="polite">
        {liveAnnouncement}
      </span>

      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>Routine Builder · Configurable Widgets &amp; Live Voice</span>
          <h1 className={styles.title}>Builder</h1>
          <p className={styles.subtitle}>
            Use Talk to Build to assemble routines live as you speak, or drag exercises and songs from the library on
            the right.
          </p>
        </div>
        <Button variant="primary" icon="add" onClick={handleCreateNewRoutine}>
          New Routine
        </Button>
      </header>

      <div className={styles.savedStrip} role="tablist" aria-label="Saved routines">
        {data.customWorkouts.map((w) => {
          const isCurrent = selectedWorkout?.id === w.id;
          const isToday = data.activeTodayWorkoutId === w.id;
          const stats = getRoutinePlayStats(w.id, data.sessions);
          const mins = getWorkoutExactDurationMin(w);
          return (
            <button
              key={w.id}
              type="button"
              role="tab"
              aria-selected={isCurrent}
              className={`${styles.savedTab} ${isCurrent ? styles.savedTabActive : ''}`}
              onClick={() => setSelectedId(w.id)}
            >
              <span className={styles.savedNameRow}>
                {isToday && <span className={styles.todayDot} title="Active Today" aria-hidden="true" />}
                <span className={styles.savedName}>{w.name}</span>
              </span>
              <span className={`${styles.savedMeta} mono-tabular`}>
                {mins} min · {stats.playCount} {stats.playCount === 1 ? 'play' : 'plays'}
                {isToday ? ' · Today' : ''}
              </span>
            </button>
          );
        })}
      </div>

      <div className={styles.builderLayout}>
        <Card className={styles.canvasCard}>
          {selectedWorkout ? (
            <>
              <div className={styles.canvasHeader}>
                <div className={styles.canvasTopRow}>
                  <div className={styles.titleInputWrap}>
                    <input
                      type="text"
                      aria-label="Routine name"
                      className={styles.titleInput}
                      value={selectedWorkout.name}
                      onChange={(e) => persistDraft({ ...selectedWorkout, name: e.target.value })}
                    />
                    <span className={`material-symbols-outlined ${styles.titleEditIcon}`} aria-hidden="true">
                      edit
                    </span>
                  </div>

                  <div className={styles.canvasActions}>
                    {!isSelectedToday && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="today"
                        onClick={() => setActiveTodayWorkout(selectedWorkout.id)}
                      >
                        Use Today
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      icon="play_arrow"
                      disabled={blockCount === 0}
                      onClick={() => navigate(`/session/${selectedWorkout.id}`)}
                    >
                      Run{activeExactMin > 0 ? ` (${activeExactMin}m)` : ''}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="delete"
                      onClick={() => setConfirmDeleteOpen(true)}
                      aria-label="Delete routine"
                    />
                  </div>
                </div>

                <div className={`${styles.metaLine} mono-tabular`}>
                  <span>
                    {blockCount} {blockCount === 1 ? 'exercise' : 'exercises'}
                  </span>
                  <span className={styles.metaSep} aria-hidden="true">·</span>
                  <span>{activeExactMin} min</span>
                  <span className={styles.metaSep} aria-hidden="true">·</span>
                  <span>
                    Played {activeStats?.playCount ?? 0}{' '}
                    {(activeStats?.playCount ?? 0) === 1 ? 'time' : 'times'}
                  </span>
                  {isSelectedToday && <Badge tone="success">Active Today</Badge>}
                </div>
              </div>

              {data.localAi.speechToRoutineEnabled && (
                <InlineVoiceBuilderBar
                  key={selectedWorkout.id}
                  activeWorkout={selectedWorkout}
                  songOptions={songOptions}
                  onApplyLivePatch={handleApplyLivePatch}
                />
              )}

              <div
                ref={dropZoneRef}
                className={[
                  styles.dropZone,
                  activeDrag ? styles.dropZoneReady : '',
                  activeDrag?.isOverCanvas ? styles.dropZoneActive : '',
                ].join(' ')}
              >
                {blockCount === 0 ? (
                  <div className={styles.emptyDrop}>
                    <span
                      className={`material-symbols-outlined ${styles.emptyDropIcon}`}
                      aria-hidden="true"
                    >
                      {activeDrag?.isOverCanvas ? 'add_circle' : 'drag_pan'}
                    </span>
                    <p className={activeDrag?.isOverCanvas ? styles.emptyDropActiveText : undefined}>
                      {activeDrag?.isOverCanvas
                        ? `Drop to add “${activeDrag.payload.label}”`
                        : data.localAi.speechToRoutineEnabled
                          ? 'Click Talk to Build above, or drag exercises and songs from the Exercise Library.'
                          : 'Drag exercises or songs from the Exercise Library on the right, or click + Add.'}
                    </p>
                  </div>
                ) : (
                  <ul ref={listRef} className={styles.blockList}>
                    {selectedWorkout.blocks.map((blk, idx) => {
                      const widget = resolveBlockWidget(blk);
                      const isDraggingThis =
                        activeDrag?.payload.kind === 'reorder' &&
                        activeDrag.payload.fromIndex === idx;
                      const showInsertBefore =
                        activeDrag?.isOverCanvas && activeDrag.insertIndex === idx;
                      const showInsertAfter =
                        activeDrag?.isOverCanvas &&
                        idx === blockCount - 1 &&
                        activeDrag.insertIndex === blockCount;

                      return (
                        <li
                          key={blk.id}
                          className={[
                            styles.blockItem,
                            isDraggingThis ? styles.dragging : '',
                            showInsertBefore ? styles.insertBefore : '',
                            showInsertAfter ? styles.insertAfter : '',
                          ].join(' ')}
                        >
                          <span
                            className={styles.dragHandle}
                            title="Drag to reorder"
                            aria-hidden="true"
                            onPointerDown={(e) =>
                              startPointerDrag(
                                { kind: 'reorder', fromIndex: idx, label: blk.title },
                                e,
                              )
                            }
                          >
                            <span className="material-symbols-outlined">drag_indicator</span>
                          </span>

                          <div className={styles.blkInfo}>
                            <div className={styles.blkTitleRow}>
                              <span className={styles.blkTitle}>{blk.title}</span>
                              <Badge tone="accent">{getWidgetBadgeLabel(widget, blk)}</Badge>
                            </div>
                            <div className={`${styles.paletteMeta} mono-tabular`}>
                              {formatWidgetSummary(blk)}
                            </div>
                            <div className={styles.blkQuickRow}>
                              <label className={styles.miniInput}>
                                <span>Min</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={90}
                                  value={blk.durationMin}
                                  onChange={(e) =>
                                    updateBlock({
                                      ...blk,
                                      durationMin: Math.max(1, Number(e.target.value) || 10),
                                    })
                                  }
                                />
                              </label>
                              {widget.type !== 'song' && (
                                <label className={styles.miniInput}>
                                  <span>BPM</span>
                                  <input
                                    type="number"
                                    min={30}
                                    max={300}
                                    value={blk.defaultBpm}
                                    onChange={(e) => {
                                      const nextBpm = Math.max(
                                        30,
                                        Math.min(300, Number(e.target.value) || 120),
                                      );
                                      updateBlock({
                                        ...blk,
                                        defaultBpm: nextBpm,
                                        widget:
                                          widget.type === 'gallop'
                                            ? { ...widget, bpm: nextBpm }
                                            : blk.widget,
                                      });
                                    }}
                                  />
                                </label>
                              )}
                            </div>
                          </div>

                          <div className={styles.blkActions}>
                            <button
                              type="button"
                              className={styles.iconAction}
                              disabled={idx === 0}
                              onClick={() => moveBlock(idx, idx - 1)}
                              aria-label={`Move ${blk.title} up`}
                            >
                              <span className="material-symbols-outlined" aria-hidden="true">
                                arrow_upward
                              </span>
                            </button>
                            <button
                              type="button"
                              className={styles.iconAction}
                              disabled={idx === blockCount - 1}
                              onClick={() => moveBlock(idx, idx + 1)}
                              aria-label={`Move ${blk.title} down`}
                            >
                              <span className="material-symbols-outlined" aria-hidden="true">
                                arrow_downward
                              </span>
                            </button>
                            <Button variant="secondary" size="sm" onClick={() => setEditingBlock(blk)}>
                              Configure
                            </Button>
                            <button
                              type="button"
                              className={styles.iconAction}
                              onClick={() => removeBlock(blk.id)}
                              aria-label={`Remove ${blk.title}`}
                            >
                              <span className="material-symbols-outlined" aria-hidden="true">
                                close
                              </span>
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className={styles.canvasFooter}>
                <span className={styles.autoSaveHint}>Changes auto-save locally</span>
              </div>
            </>
          ) : (
            <div className={styles.emptyDrop}>
              <p>Create your first routine to start building with voice or drag-and-drop widgets.</p>
              <Button variant="primary" icon="add" onClick={handleCreateNewRoutine}>
                New Routine
              </Button>
            </div>
          )}
        </Card>

        <ExerciseLibraryPalette
          extractedSongs={extractedJobs}
          isLoadingSongs={isLoadingSongs}
          onAddPreset={(preset) => handleAddPreset(preset)}
          onAddSongWidget={(widget, title, durationMin) =>
            handleAddSongWidget(widget, title, durationMin)
          }
          onStartDrag={startPointerDrag}
        />
      </div>

      {activeDrag && (
        <div
          className={styles.dragGhost}
          style={{
            transform: `translate3d(${activeDrag.clientX + 14}px, ${activeDrag.clientY + 14}px, 0)`,
          }}
          aria-hidden="true"
        >
          <span className="material-symbols-outlined" style={{ fontSize: '1rem' }}>
            {activeDrag.isOverCanvas ? 'add_circle' : 'drag_indicator'}
          </span>
          <span>{activeDrag.payload.label}</span>
        </div>
      )}

      <BlockEditorModal
        key={editingBlock?.id ?? 'closed'}
        block={editingBlock}
        onClose={() => setEditingBlock(null)}
        onSave={(updated) => {
          updateBlock(updated);
          setEditingBlock(null);
        }}
      />

      <ModalDialog
        open={confirmDeleteOpen}
        title="Delete custom routine?"
        onClose={() => setConfirmDeleteOpen(false)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setConfirmDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleConfirmDeleteWorkout}>
              Delete Routine
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          Remove <strong>{selectedWorkout?.name}</strong> and its {blockCount} exercise blocks? Past session
          statistics will remain in Statistics.
        </p>
      </ModalDialog>
    </div>
  );
}
