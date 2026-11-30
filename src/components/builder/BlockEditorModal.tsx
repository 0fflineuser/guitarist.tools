import { useState } from 'react';
import type { CompletionMode, ScaleType, Subdivision, WorkoutBlock } from '../../domain/types';
import { NOTES, SCALE_DEFINITIONS, SHAPES } from '../../domain/music';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './BlockEditorModal.module.css';

export interface BlockEditorModalProps {
  block: WorkoutBlock | null;
  onClose: () => void;
  onSave: (updated: WorkoutBlock) => void;
}

/** Full configuration modal for an individual workout block (duration, BPM, CAGED, cues, tab). */
export function BlockEditorModal({ block, onClose, onSave }: BlockEditorModalProps) {
  const [title, setTitle] = useState(block?.title ?? '');
  const [durationMin, setDurationMin] = useState(block?.durationMin ?? 10);
  const [defaultBpm, setDefaultBpm] = useState(block?.defaultBpm ?? 120);
  const [subdivision, setSubdivision] = useState<Subdivision>(block?.subdivision ?? 2);
  const [mode, setMode] = useState<CompletionMode>(block?.mode ?? 'timer');
  const [keyIndex, setKeyIndex] = useState(block?.caged?.keyIndex ?? 4);
  const [scaleType, setScaleType] = useState<ScaleType>(block?.caged?.scaleType ?? 'minor-pentatonic');
  const [showPentatonic, setShowPentatonic] = useState(block?.caged?.showPentatonic ?? true);
  const [showChord, setShowChord] = useState(block?.caged?.showChord ?? false);
  const [showBluesNote, setShowBluesNote] = useState(block?.caged?.showBluesNote ?? false);
  const [cuesText, setCuesText] = useState((block?.cues ?? []).join('\n'));
  const [tab, setTab] = useState(block?.tab ?? '');

  if (!block) return null;

  const handleSubmit = () => {
    const cues = cuesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    onSave({
      ...block,
      title: title.trim() || block.title,
      durationMin: Math.max(1, Math.min(90, durationMin)),
      defaultBpm: Math.max(30, Math.min(300, defaultBpm)),
      subdivision,
      mode,
      caged:
        mode === 'caged-stepper'
          ? {
              keyIndex,
              scaleType,
              shapes: block.caged?.shapes?.length ? block.caged.shapes : [...SHAPES],
              showPentatonic,
              showChord,
              showBluesNote,
            }
          : block.caged,
      cues: cues.length > 0 ? cues : ['Focus on relaxed hands and clean timing.'],
      tab: tab.trim() ? tab : undefined,
    });
  };

  return (
    <ModalDialog
      open={Boolean(block)}
      title={`Configure: ${block.title}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon="save" onClick={handleSubmit}>
            Apply Changes
          </Button>
        </>
      }
    >
      <label className={styles.field}>
        <span>Exercise Title</span>
        <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>

      <div className={styles.gridThree}>
        <label className={styles.field}>
          <span>Duration (min)</span>
          <input
            type="number"
            min={1}
            max={90}
            value={durationMin}
            onChange={(e) => setDurationMin(Number(e.target.value) || 10)}
          />
        </label>

        <label className={styles.field}>
          <span>Default BPM</span>
          <input
            type="number"
            min={30}
            max={300}
            value={defaultBpm}
            onChange={(e) => setDefaultBpm(Number(e.target.value) || 120)}
          />
        </label>

        <label className={styles.field}>
          <span>Subdivision</span>
          <select value={subdivision} onChange={(e) => setSubdivision(Number(e.target.value) as Subdivision)}>
            <option value={1}>Quarter (1/4)</option>
            <option value={2}>Eighth (1/8)</option>
            <option value={3}>Triplet (1/8T)</option>
            <option value={4}>Sixteenth (1/16)</option>
          </select>
        </label>
      </div>

      <label className={styles.field}>
        <span>Practice Mode</span>
        <select value={mode} onChange={(e) => setMode(e.target.value as CompletionMode)}>
          <option value="timer">Countdown Timer</option>
          <option value="caged-stepper">CAGED 5-Shape Stepper + Timer</option>
        </select>
      </label>

      {mode === 'caged-stepper' && (
        <div className={styles.cagedBox}>
          <div className={styles.gridTwo}>
            <label className={styles.field}>
              <span>Key</span>
              <select value={keyIndex} onChange={(e) => setKeyIndex(Number(e.target.value))}>
                {NOTES.map((n, idx) => (
                  <option key={n} value={idx}>
                    {n}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.field}>
              <span>Scale</span>
              <select value={scaleType} onChange={(e) => setScaleType(e.target.value as ScaleType)}>
                {(Object.keys(SCALE_DEFINITIONS) as ScaleType[]).map((key) => (
                  <option key={key} value={key}>
                    {SCALE_DEFINITIONS[key].label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className={styles.checkRow}>
            <label className={styles.checkLabel}>
              <input type="checkbox" checked={showPentatonic} onChange={(e) => setShowPentatonic(e.target.checked)} />
              Highlight Pentatonic
            </label>
            <label className={styles.checkLabel}>
              <input type="checkbox" checked={showChord} onChange={(e) => setShowChord(e.target.checked)} />
              Highlight Triads
            </label>
            <label className={styles.checkLabel}>
              <input type="checkbox" checked={showBluesNote} onChange={(e) => setShowBluesNote(e.target.checked)} />
              Show b5 Blue Note
            </label>
          </div>
        </div>
      )}

      <label className={styles.field}>
        <span>Coaching Cues (one per line)</span>
        <textarea rows={3} value={cuesText} onChange={(e) => setCuesText(e.target.value)} />
      </label>

      <label className={styles.field}>
        <span>ASCII Tab Snippet (optional)</span>
        <textarea
          rows={6}
          className="mono-tabular"
          value={tab}
          onChange={(e) => setTab(e.target.value)}
          placeholder="e|---7h10---|"
        />
      </label>
    </ModalDialog>
  );
}
