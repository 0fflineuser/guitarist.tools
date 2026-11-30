import { useState } from 'react';
import type { CompletionMode, ScaleType, Subdivision, WorkoutBlock } from '../../domain/types';
import { NOTES, SCALE_DEFINITIONS, SHAPES } from '../../domain/music';
import { parseAsciiTabToBars, type TabBar } from '../../domain/tabModel';
import { exportTabDocumentToPdf } from '../../domain/pdf/exportTabPdf';
import { DEFAULT_GUITAR_TUNING } from '../../domain/pdf/types';
import {
  createEmptyBar,
  createUid,
  getFolderBreadcrumbs,
  tabBarsToAsciiSnippet,
} from '../../domain/tabBuilder';
import { useTabLibrary } from '../../state/tabLibraryDb';
import { Button, ModalDialog } from '../ui/Primitives';
import { TabBuilderEditor } from '../tabBuilder/TabBuilderEditor';
import styles from './BlockEditorModal.module.css';

export interface BlockEditorModalProps {
  block: WorkoutBlock | null;
  onClose: () => void;
  onSave: (updated: WorkoutBlock) => void;
}

function initializeBlockBars(block: WorkoutBlock | null): TabBar[] {
  if (block?.tabBars && block.tabBars.length > 0) {
    return block.tabBars;
  }
  if (block?.tab && block.tab.trim().length > 0) {
    const parsed = parseAsciiTabToBars(block.tab);
    if (parsed.length > 0) return parsed;
  }
  return [createEmptyBar(0, 4, 16), createEmptyBar(1, 4, 16)];
}

function hasAnyNotes(bars: readonly TabBar[]): boolean {
  return bars.some((b) => b.columns.some((c) => c.notes.length > 0));
}

/**
 * Full configuration modal for an individual workout block (duration, BPM, CAGED, cues)
 * powered by the interactive Guitar-Pro-style Tab Builder + IndexedDB My Tabs library picker.
 */
export function BlockEditorModal({ block, onClose, onSave }: BlockEditorModalProps) {
  const { library, upsertTab } = useTabLibrary();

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

  const [tabBars, setTabBars] = useState<TabBar[]>(() => initializeBlockBars(block));
  const [linkedTabId, setLinkedTabId] = useState<string>(block?.tabId ?? '');
  const [savedToast, setSavedToast] = useState<string | null>(null);

  if (!block) return null;

  const handleLoadFromLibrary = (tabId: string) => {
    setLinkedTabId(tabId);
    setSavedToast(null);
    if (!tabId) return;
    const found = library.tabs.find((t) => t.id === tabId);
    if (!found) return;
    setTabBars(found.bars);
    setDefaultBpm(found.bpm);
    if (!title.trim() || title === 'Custom Technique Drill') {
      setTitle(found.title);
    }
  };

  const handleSaveToLibrary = () => {
    const now = new Date().toISOString();
    const docId = linkedTabId || createUid('tabdoc');
    const existing = library.tabs.find((t) => t.id === docId);
    upsertTab({
      id: docId,
      title: title.trim() || block.title || 'Routine Exercise Tab',
      artist: existing?.artist ?? 'Routine Builder',
      folderId: existing?.folderId ?? null,
      bpm: defaultBpm,
      bars: tabBars,
      starred: existing?.starred,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    setLinkedTabId(docId);
    setSavedToast('Saved to My Tabs library');
  };

  const handleSubmit = () => {
    const cues = cuesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    const hasNotes = hasAnyNotes(tabBars);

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
      tabBars: hasNotes ? tabBars : undefined,
      tab: hasNotes ? tabBarsToAsciiSnippet(tabBars) : undefined,
      tabId: linkedTabId || undefined,
    });
  };

  const formatTabOptionLabel = (tabId: string) => {
    const t = library.tabs.find((item) => item.id === tabId);
    if (!t) return '';
    const crumbs = getFolderBreadcrumbs(library.folders, t.folderId);
    const prefix = crumbs.length > 0 ? `${crumbs.map((f) => f.name).join(' / ')} / ` : '';
    return `${prefix}${t.title} (${t.bars.length} bars · ${t.bpm} BPM)`;
  };

  return (
    <ModalDialog
      open={Boolean(block)}
      size="xl"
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
      <div className={styles.gridTwo}>
        <label className={styles.field}>
          <span>Exercise Title</span>
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>

        <label className={styles.field}>
          <span>Practice Mode</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as CompletionMode)}>
            <option value="timer">Countdown Timer</option>
            <option value="caged-stepper">CAGED 5-Shape Stepper + Timer</option>
          </select>
        </label>
      </div>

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
        <textarea
          className={styles.cuesTextarea}
          rows={Math.max(3, Math.min(8, cuesText.split('\n').length))}
          value={cuesText}
          onChange={(e) => setCuesText(e.target.value)}
        />
      </label>

      <section className={styles.tabBuilderSection} aria-label="Exercise Tab Builder">
        <div className={styles.tabBuilderHeader}>
          <div>
            <span className={styles.sectionHeading}>Exercise Tablature (Tab Builder)</span>
            <p className={styles.sectionSub}>
              Click any string line to place frets, add hammer-ons/pull-offs/bends/palm mutes, or load a saved tab from
              your folders.
            </p>
          </div>

          <div className={styles.tabLibraryControls}>
            <select
              className={styles.librarySelect}
              value={linkedTabId}
              onChange={(e) => handleLoadFromLibrary(e.target.value)}
              aria-label="Load saved tab from My Tabs library"
            >
              <option value="">Load from My Tabs…</option>
              {library.tabs.map((t) => (
                <option key={t.id} value={t.id}>
                  {formatTabOptionLabel(t.id)}
                </option>
              ))}
            </select>

            <Button
              variant="secondary"
              size="sm"
              icon="bookmark_add"
              disabled={!hasAnyNotes(tabBars)}
              onClick={handleSaveToLibrary}
            >
              Save to My Tabs
            </Button>

            <Button
              variant="secondary"
              size="sm"
              icon="picture_as_pdf"
              disabled={!hasAnyNotes(tabBars)}
              onClick={() => {
                const cues = cuesText
                  .split('\n')
                  .map((line) => line.trim())
                  .filter(Boolean);
                void exportTabDocumentToPdf({
                  title: title.trim() || block.title || 'Exercise Tab',
                  subtitle: block.subtitle,
                  tuning: DEFAULT_GUITAR_TUNING,
                  bpm: defaultBpm,
                  notes: cues,
                  tracks: [{ name: title.trim() || block.title || 'Exercise Tab', bpm: defaultBpm, bars: tabBars }],
                });
              }}
            >
              Export PDF
            </Button>

            {hasAnyNotes(tabBars) && (
              <Button
                variant="ghost"
                size="sm"
                icon="delete_sweep"
                onClick={() => {
                  setTabBars([createEmptyBar(0, 4, 16), createEmptyBar(1, 4, 16)]);
                  setLinkedTabId('');
                  setSavedToast(null);
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </div>

        {savedToast && (
          <div className={styles.savedNotice} role="status">
            {savedToast}
          </div>
        )}

        <TabBuilderEditor
          bars={tabBars}
          bpm={defaultBpm}
          compact
          onChangeBars={(next) => {
            setTabBars(next);
            if (savedToast) setSavedToast(null);
          }}
          onChangeBpm={setDefaultBpm}
        />
      </section>
    </ModalDialog>
  );
}
