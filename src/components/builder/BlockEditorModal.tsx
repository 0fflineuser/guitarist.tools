import { useState } from 'react';
import type { CompletionMode, ScaleType, Subdivision, WorkoutBlock } from '../../domain/types';
import { NOTES, SCALE_DEFINITIONS, SHAPES } from '../../domain/music';
import { parseAsciiTabToBars, recomputeBarsMidiForTuning, type TabBar } from '../../domain/tabModel';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  formatTuningSummary,
  normalizeGuitarTuning,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import { exportTabDocumentToPdf } from '../../domain/pdf/exportTabPdf';
import {
  createEmptyBar,
  createUid,
  getFolderBreadcrumbs,
  tabBarsToAsciiSnippet,
} from '../../domain/tabBuilder';
import { usePractice } from '../../state/store';
import { useTabLibrary } from '../../state/tabLibraryDb';
import { Button, ModalDialog } from '../ui/Primitives';
import { showAppToast } from '../ui/AppToast';
import { TabTuningControl } from '../tabs/TabTuningControl';
import { TabBuilderEditor } from '../tabBuilder/TabBuilderEditor';
import styles from './BlockEditorModal.module.css';

export interface BlockEditorModalProps {
  block: WorkoutBlock | null;
  onClose: () => void;
  onSave: (updated: WorkoutBlock) => void;
}

function initializeBlockBars(block: WorkoutBlock | null, tuning: GuitarTuningConfig): TabBar[] {
  if (block?.tabBars && block.tabBars.length > 0) {
    return block.tabBars;
  }
  if (block?.tab && block.tab.trim().length > 0) {
    const parsed = parseAsciiTabToBars(block.tab, tuning);
    if (parsed.length > 0) return parsed;
  }
  return [createEmptyBar(0, 4, 16), createEmptyBar(1, 4, 16)];
}

function resolveInitialBlockTuning(
  block: WorkoutBlock | null,
  globalTuning: GuitarTuningConfig,
): GuitarTuningConfig {
  if (block?.tabTuning) return normalizeGuitarTuning(block.tabTuning);
  // Existing 6-string ASCII/structured blocks without explicit tuning default to 6-string Standard E
  if ((block?.tabBars && block.tabBars.length > 0) || (block?.tab && block.tab.trim().length > 0)) {
    return DEFAULT_GUITAR_TUNING_CONFIG;
  }
  return normalizeGuitarTuning(globalTuning);
}

function hasAnyNotes(bars: readonly TabBar[]): boolean {
  return bars.some((b) => b.columns.some((c) => c.notes.length > 0));
}

/**
 * Full configuration modal for an individual workout block (duration, BPM, CAGED, cues)
 * powered by the interactive Guitar-Pro-style Tab Builder + IndexedDB My Tabs library picker.
 */
export function BlockEditorModal({ block, onClose, onSave }: BlockEditorModalProps) {
  const { data } = usePractice();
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

  const [tabTuning, setTabTuning] = useState<GuitarTuningConfig>(() =>
    resolveInitialBlockTuning(block, data.guitarTuning),
  );
  const [tabBars, setTabBars] = useState<TabBar[]>(() =>
    initializeBlockBars(block, resolveInitialBlockTuning(block, data.guitarTuning)),
  );
  const [linkedTabId, setLinkedTabId] = useState<string>(block?.tabId ?? '');

  if (!block) return null;

  const handleChangeTabTuning = (nextTuning: GuitarTuningConfig) => {
    setTabTuning(nextTuning);
    setTabBars((prev) => recomputeBarsMidiForTuning(prev, nextTuning));
  };

  const handleLoadFromLibrary = (tabId: string) => {
    setLinkedTabId(tabId);
    if (!tabId) return;
    const found = library.tabs.find((t) => t.id === tabId);
    if (!found) return;
    setTabTuning(normalizeGuitarTuning(found.tuning));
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
      tuning: tabTuning,
      bars: tabBars,
      starred: existing?.starred,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    setLinkedTabId(docId);
    showAppToast({ tone: 'success', message: 'Saved to My Tabs library' });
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
      tabTuning: hasNotes ? tabTuning : undefined,
      tab: hasNotes ? tabBarsToAsciiSnippet(tabBars, tabTuning) : undefined,
      tabId: linkedTabId || undefined,
    });
  };

  const formatTabOptionLabel = (tabId: string) => {
    const t = library.tabs.find((item) => item.id === tabId);
    if (!t) return '';
    const crumbs = getFolderBreadcrumbs(library.folders, t.folderId);
    const prefix = crumbs.length > 0 ? `${crumbs.map((f) => f.name).join(' / ')} / ` : '';
    const barLabel = t.bars.length === 1 ? 'bar' : 'bars';
    return `${prefix}${t.title} (${t.bars.length} ${barLabel} · ${t.bpm} BPM)`;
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

      <fieldset
        className={`${styles.cagedBox} ${mode !== 'caged-stepper' ? styles.cagedBoxDisabled : ''}`}
        disabled={mode !== 'caged-stepper'}
      >
        <div className={styles.cagedHeaderRow}>
          <span className={styles.cagedHeading}>CAGED 5-Shape Fretboard Options</span>
          <span className={styles.cagedModeTag}>
            {mode === 'caged-stepper' ? 'Active' : 'Switch Practice Mode to CAGED Stepper to enable'}
          </span>
        </div>
        <div className={styles.cagedCompactRow}>
          <label className={styles.cagedInlineField}>
            <span>Key</span>
            <select value={keyIndex} onChange={(e) => setKeyIndex(Number(e.target.value))}>
              {NOTES.map((n, idx) => (
                <option key={n} value={idx}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>Scale</span>
            <select value={scaleType} onChange={(e) => setScaleType(e.target.value as ScaleType)}>
              {(Object.keys(SCALE_DEFINITIONS) as ScaleType[]).map((key) => (
                <option key={key} value={key}>
                  {SCALE_DEFINITIONS[key].label}
                </option>
              ))}
            </select>
          </label>

          <div className={styles.checkRow}>
            <label className={styles.checkLabel}>
              <input type="checkbox" checked={showPentatonic} onChange={(e) => setShowPentatonic(e.target.checked)} />
              Pentatonic
            </label>
            <label className={styles.checkLabel}>
              <input type="checkbox" checked={showChord} onChange={(e) => setShowChord(e.target.checked)} />
              Triads
            </label>
            <label className={styles.checkLabel}>
              <input type="checkbox" checked={showBluesNote} onChange={(e) => setShowBluesNote(e.target.checked)} />
              b5 Blue Note
            </label>
          </div>
        </div>
      </fieldset>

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
            <TabTuningControl value={tabTuning} onChange={handleChangeTabTuning} />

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
                  tuning: formatTuningSummary(tabTuning),
                  guitarTuning: tabTuning,
                  bpm: defaultBpm,
                  notes: cues,
                  tracks: [
                    {
                      name: title.trim() || block.title || 'Exercise Tab',
                      bpm: defaultBpm,
                      guitarTuning: tabTuning,
                      bars: tabBars,
                    },
                  ],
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
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </div>

        <TabBuilderEditor
          bars={tabBars}
          bpm={defaultBpm}
          tuning={tabTuning}
          compact
          onChangeBars={(next) => {
            setTabBars(next);
          }}
          onChangeBpm={setDefaultBpm}
        />
      </section>
    </ModalDialog>
  );
}
