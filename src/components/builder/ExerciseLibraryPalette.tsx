import { useState } from 'react';
import type { ExerciseTemplate, SongItem } from '../../domain/types';
import { EXERCISES } from '../../data/exercises';
import { SONG_LADDER } from '../../data/songs';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import styles from '../../pages/WorkoutsPage.module.css';

interface ExerciseLibraryPaletteProps {
  onAddTemplate: (template: ExerciseTemplate) => void;
  onAddSong: (song: SongItem, part: 'rhythm' | 'solo') => void;
  onDragStateChange: (isDragging: boolean) => void;
}

/** Draggable palette of built-in technique exercises and Song Ladder sections. */
export function ExerciseLibraryPalette({
  onAddTemplate,
  onAddSong,
  onDragStateChange,
}: ExerciseLibraryPaletteProps) {
  const [paletteTab, setPaletteTab] = useState<'techniques' | 'songs'>('techniques');

  return (
    <Card className={styles.paletteCard}>
      <div className={styles.paletteHeader}>
        <h2 className={styles.paletteTitle}>Exercise Library</h2>
        <SegmentedControl
          ariaLabel="Library category"
          value={paletteTab}
          onChange={setPaletteTab}
          options={[
            { value: 'techniques', label: 'Techniques' },
            { value: 'songs', label: 'Songs' },
          ]}
        />
      </div>
      <p className={styles.paletteHint}>Drag into your routine, or tap + Add.</p>

      <div className={styles.paletteList}>
        {paletteTab === 'techniques'
          ? EXERCISES.map((tpl) => (
              <div
                key={tpl.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-gt-type', 'template');
                  e.dataTransfer.setData('application/x-gt-id', tpl.id);
                  onDragStateChange(true);
                }}
                onDragEnd={() => onDragStateChange(false)}
                className={styles.paletteItem}
              >
                <div className={styles.paletteInfo}>
                  <div className={styles.paletteName}>{tpl.title}</div>
                  <div className={styles.paletteMeta}>
                    <span className="mono-tabular">{tpl.defaultDurationMin}m</span> ·{' '}
                    <span className="mono-tabular">{tpl.defaultBpm} BPM</span>
                  </div>
                </div>
                <Button variant="secondary" size="sm" icon="add" onClick={() => onAddTemplate(tpl)}>
                  Add
                </Button>
              </div>
            ))
          : SONG_LADDER.map((song) => (
              <div
                key={song.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-gt-type', 'song');
                  e.dataTransfer.setData('application/x-gt-id', `${song.id}:rhythm`);
                  onDragStateChange(true);
                }}
                onDragEnd={() => onDragStateChange(false)}
                className={styles.paletteItem}
              >
                <div className={styles.paletteInfo}>
                  <div className={styles.paletteName}>{song.title}</div>
                  <div className={styles.paletteMeta}>
                    {song.artist} · <span className="mono-tabular">{song.bpm} BPM</span>
                  </div>
                </div>
                <div className={styles.songAddBtns}>
                  <Button variant="secondary" size="sm" onClick={() => onAddSong(song, 'rhythm')}>
                    + Rhythm
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => onAddSong(song, 'solo')}>
                    + Solo
                  </Button>
                </div>
              </div>
            ))}
      </div>
    </Card>
  );
}
