import { useState, type DragEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { ExerciseTemplate, SongItem, Workout, WorkoutBlock } from '../domain/types';
import { EXERCISES } from '../data/exercises';
import { SONG_LADDER } from '../data/songs';
import { getWorkoutTotalMinutes, songToBlock, templateToBlock } from '../domain/progress';
import { usePractice } from '../state/store';
import { Badge, Button, Card, ModalDialog } from '../components/ui/Primitives';
import { showAppToast } from '../components/ui/AppToast';
import { BlockEditorModal } from '../components/builder/BlockEditorModal';
import { ExerciseLibraryPalette } from '../components/builder/ExerciseLibraryPalette';
import styles from './WorkoutsPage.module.css';

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export default function WorkoutsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data, upsertCustomWorkout, deleteCustomWorkout } = usePractice();

  const editParam = searchParams.get('edit');
  const draft: Workout | null =
    data.customWorkouts.find((w) => w.id === editParam) ?? data.customWorkouts[0] ?? null;

  const [editingBlock, setEditingBlock] = useState<WorkoutBlock | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const [isDraggingFromLibrary, setIsDraggingFromLibrary] = useState(false);

  const selectWorkout = (workout: Workout) => {
    setSearchParams({ edit: workout.id }, { replace: true });
  };

  const handleCreateNew = () => {
    const fresh: Workout = {
      id: uid('workout'),
      name: 'New Practice Routine',
      description: 'Drag exercises from the library and configure durations & BPM.',
      isPinned: true,
      blocks: [],
      updatedAt: new Date().toISOString(),
    };
    upsertCustomWorkout(fresh);
    selectWorkout(fresh);
  };

  const persistDraft = (next: Workout) => {
    upsertCustomWorkout(next);
  };

  const insertBlock = (block: WorkoutBlock, atIndex?: number) => {
    if (!draft) return;
    const blocks = [...draft.blocks];
    if (atIndex !== undefined && atIndex >= 0 && atIndex <= blocks.length) {
      blocks.splice(atIndex, 0, block);
    } else {
      blocks.push(block);
    }
    persistDraft({ ...draft, blocks });
  };

  const addTemplate = (template: ExerciseTemplate, atIndex?: number) => {
    const block = { ...templateToBlock(template, 'full'), id: uid('blk') };
    insertBlock(block, atIndex);
  };

  const addSongSection = (song: SongItem, part: 'rhythm' | 'solo', atIndex?: number) => {
    const block = { ...songToBlock(song, part, data.songProgress[song.id], 10), id: uid('blk') };
    insertBlock(block, atIndex);
  };

  const addCustomExercise = () => {
    insertBlock({
      id: uid('blk'),
      exerciseId: uid('custom-ex'),
      title: 'Custom Technique Drill',
      category: 'custom',
      mode: 'timer',
      durationMin: 10,
      defaultBpm: 120,
      subdivision: 2,
      beatsPerBar: 4,
      cues: ['Focus on clean timing and relaxed picking hand.'],
    });
  };

  const moveBlock = (fromIdx: number, toIdx: number) => {
    if (!draft || fromIdx === toIdx || toIdx < 0 || toIdx >= draft.blocks.length) return;
    const nextBlocks = [...draft.blocks];
    const [moved] = nextBlocks.splice(fromIdx, 1);
    if (!moved) return;
    nextBlocks.splice(toIdx, 0, moved);
    persistDraft({ ...draft, blocks: nextBlocks });
  };

  const removeBlock = (blockId: string) => {
    if (!draft) return;
    persistDraft({ ...draft, blocks: draft.blocks.filter((b) => b.id !== blockId) });
  };

  const updateBlock = (updated: WorkoutBlock) => {
    if (!draft) return;
    persistDraft({ ...draft, blocks: draft.blocks.map((b) => (b.id === updated.id ? updated : b)) });
  };

  const handleRowDrop = (e: DragEvent, targetIndex: number) => {
    e.preventDefault();
    const libType = e.dataTransfer.getData('application/x-gt-type');
    if (libType === 'template') {
      const templateId = e.dataTransfer.getData('application/x-gt-id');
      const tpl = EXERCISES.find((ex) => ex.id === templateId);
      if (tpl) addTemplate(tpl, targetIndex);
    } else if (libType === 'song') {
      const [songId, part] = e.dataTransfer.getData('application/x-gt-id').split(':');
      const song = SONG_LADDER.find((s) => s.id === songId);
      if (song) addSongSection(song, part === 'solo' ? 'solo' : 'rhythm', targetIndex);
    } else if (dragIndex !== null) {
      moveBlock(dragIndex, targetIndex);
    }
    setDragIndex(null);
    setDropTargetIndex(null);
    setIsDraggingFromLibrary(false);
  };

  const handleCanvasDrop = (e: DragEvent) => {
    e.preventDefault();
    if (!draft) return;
    handleRowDrop(e, draft.blocks.length);
  };

  const handleConfirmDeleteWorkout = () => {
    if (!draft) return;
    const deletedName = draft.name;
    const id = draft.id;
    deleteCustomWorkout(id);
    const remaining = data.customWorkouts.filter((w) => w.id !== id);
    if (remaining[0]) {
      selectWorkout(remaining[0]);
    } else {
      setSearchParams({}, { replace: true });
    }
    setConfirmDeleteOpen(false);
    showAppToast({ tone: 'info', message: `Deleted routine "${deletedName}".` });
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>Drag-and-Drop Practice Studio</span>
          <h1 className={styles.title}>Routine &amp; Workout Builder</h1>
          <p className={styles.subtitle}>
            Drag exercises from the library into your routine, drag handles to reorder, and configure every block&apos;s
            duration (10 min default), BPM, subdivision, CAGED scale, and tabs.
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
          <Button variant="secondary" icon="queue_music" onClick={() => navigate('/tab-builder')}>
            Tab Builder
          </Button>
          <Button variant="primary" icon="add" onClick={handleCreateNew}>
            New Routine
          </Button>
        </div>
      </header>

      <div className={styles.savedStrip}>
        {data.customWorkouts.map((w) => (
          <button
            key={w.id}
            type="button"
            className={`${styles.savedTab} ${draft?.id === w.id ? styles.savedTabActive : ''}`}
            onClick={() => selectWorkout(w)}
          >
            <span className={styles.savedName}>{w.name}</span>
            <span className={`${styles.savedMeta} mono-tabular`}>
              {w.blocks.length} blocks · {getWorkoutTotalMinutes(w)}m
            </span>
          </button>
        ))}
      </div>

      <div className={styles.builderLayout}>
        <Card className={styles.canvasCard}>
          {draft ? (
            <>
              <div className={styles.canvasHeader}>
                <div className={styles.nameInputs}>
                  <input
                    type="text"
                    className={styles.titleInput}
                    value={draft.name}
                    onChange={(e) => persistDraft({ ...draft, name: e.target.value })}
                    aria-label="Routine name"
                  />
                  <input
                    type="text"
                    className={styles.descInput}
                    value={draft.description}
                    title={draft.description}
                    onChange={(e) => persistDraft({ ...draft, description: e.target.value })}
                    placeholder="Short description..."
                    aria-label="Routine description"
                  />
                </div>

                <div className={styles.canvasActions}>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={draft.isPinned ? 'keep' : 'keep_off'}
                    onClick={() => persistDraft({ ...draft, isPinned: !draft.isPinned })}
                  >
                    {draft.isPinned ? 'Pinned' : 'Pin'}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    icon="play_arrow"
                    disabled={draft.blocks.length === 0}
                    onClick={() => navigate(`/session/${draft.id}`)}
                  >
                    Run ({getWorkoutTotalMinutes(draft)}m)
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    icon="delete"
                    onClick={() => setConfirmDeleteOpen(true)}
                    aria-label="Delete routine"
                  />
                </div>
              </div>

              <div
                className={`${styles.dropZone} ${isDraggingFromLibrary ? styles.dropZoneActive : ''}`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleCanvasDrop}
              >
                {draft.blocks.length === 0 ? (
                  <div className={styles.emptyDrop}>
                    <p>Drag any technique or song from the Library palette here, or use the + Add buttons.</p>
                  </div>
                ) : (
                  <ul className={styles.blockList}>
                    {draft.blocks.map((blk, idx) => (
                      <li
                        key={blk.id}
                        draggable
                        onDragStart={(e) => {
                          setDragIndex(idx);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDropTargetIndex(idx);
                        }}
                        onDragLeave={() => setDropTargetIndex((cur) => (cur === idx ? null : cur))}
                        onDrop={(e) => {
                          e.stopPropagation();
                          handleRowDrop(e, idx);
                        }}
                        onDragEnd={() => {
                          setDragIndex(null);
                          setDropTargetIndex(null);
                        }}
                        className={`${styles.blockItem} ${dragIndex === idx ? styles.dragging : ''} ${
                          dropTargetIndex === idx && dragIndex !== idx ? styles.dropHighlight : ''
                        }`}
                      >
                        <span className={styles.dragHandle} title="Drag to reorder" aria-hidden="true">
                          <span className="material-symbols-outlined">drag_indicator</span>
                        </span>

                        <div className={styles.blkInfo}>
                          <div className={styles.blkTitleRow}>
                            <span className={styles.blkTitle}>{blk.title}</span>
                            {blk.mode === 'caged-stepper' && <Badge tone="accent">CAGED</Badge>}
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
                                  updateBlock({ ...blk, durationMin: Math.max(1, Number(e.target.value) || 10) })
                                }
                              />
                            </label>
                            <label className={styles.miniInput}>
                              <span>BPM</span>
                              <input
                                type="number"
                                min={30}
                                max={300}
                                value={blk.defaultBpm}
                                onChange={(e) =>
                                  updateBlock({
                                    ...blk,
                                    defaultBpm: Math.max(30, Math.min(300, Number(e.target.value) || 120)),
                                  })
                                }
                              />
                            </label>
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
                            disabled={idx === draft.blocks.length - 1}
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
                    ))}
                  </ul>
                )}
              </div>

              <div className={styles.canvasFooter}>
                <Button variant="secondary" size="sm" icon="add_circle" onClick={addCustomExercise}>
                  Add Custom Exercise
                </Button>
                <span className={styles.autoSaveHint}>Changes auto-save locally</span>
              </div>
            </>
          ) : (
            <div className={styles.emptyDrop}>
              <p>Create your first custom routine to get started.</p>
              <Button variant="primary" icon="add" onClick={handleCreateNew}>
                Create Routine
              </Button>
            </div>
          )}
        </Card>

        <ExerciseLibraryPalette
          onAddTemplate={(tpl) => addTemplate(tpl)}
          onAddSong={(song, part) => addSongSection(song, part)}
          onDragStateChange={setIsDraggingFromLibrary}
        />
      </div>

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
            <Button variant="danger" onClick={handleConfirmDeleteWorkout}>
              Delete Routine
            </Button>
            <Button variant="secondary" autoFocus onClick={() => setConfirmDeleteOpen(false)}>
              Cancel
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          Remove <strong>{draft?.name}</strong> and its {draft?.blocks.length ?? 0} exercise blocks?
        </p>
      </ModalDialog>
    </div>
  );
}
