import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import {
  parseAsciiTabToBars,
  recomputeBarsMidiForTuning,
  type TabTrack,
  type TabTrackRole,
  type UploadedTabSong,
} from '../../domain/tabModel';
import {
  formatTuningShortName,
  normalizeGuitarTuning,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import {
  GEMINI_TAB_MODEL,
  importTabPdf,
  resolveImportedBpm,
  type PdfImportProgress,
} from '../../audio/pdfTabImporter';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { usePractice } from '../../state/store';
import { Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import { TabTuningControl } from './TabTuningControl';
import styles from './UploadTabModal.module.css';

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

interface TrackRoleOption {
  value: TabTrackRole;
  label: string;
  defaultName: string;
  icon: string;
}

const TRACK_ROLE_OPTIONS: readonly TrackRoleOption[] = [
  { value: 'rhythm', label: 'Rhythm', defaultName: 'Rhythm Guitar', icon: 'graphic_eq' },
  { value: 'lead', label: 'Lead', defaultName: 'Lead Guitar', icon: 'bolt' },
  { value: 'solo', label: 'Solo', defaultName: 'Solo Section', icon: 'auto_awesome' },
  { value: 'clean', label: 'Clean / Intro', defaultName: 'Clean / Intro', icon: 'music_note' },
  { value: 'custom', label: 'Custom', defaultName: 'Custom Track', icon: 'tune' },
];

interface UploadTabModalProps {
  open: boolean;
  defaultSongId?: string | null;
  songs: readonly UploadedTabSong[];
  onClose: () => void;
  onImported: (song: UploadedTabSong, trackId: string) => void;
}

/** Modal to upload & parse a tab PDF (via Gemini 4 Hydrogen or local PDF text) or paste ASCII into a song track. */
export function UploadTabModal({ open, defaultSongId, songs, onClose, onImported }: UploadTabModalProps) {
  const { data, setGeminiApiKey, upsertTabSong } = usePractice();
  const idPrefix = useId();

  const [targetMode, setTargetMode] = useState<'new' | 'existing'>(defaultSongId ? 'existing' : 'new');
  const [existingSongId, setExistingSongId] = useState<string>(defaultSongId || songs[0]?.id || '');
  const [songTitle, setSongTitle] = useState('');
  const [songArtist, setSongArtist] = useState('');
  const [trackName, setTrackName] = useState('Rhythm Guitar');
  const [trackRole, setTrackRole] = useState<TabTrackRole>('rhythm');
  const [bpmInput, setBpmInput] = useState('');
  const [tabTuning, setTabTuning] = useState<GuitarTuningConfig>(() =>
    normalizeGuitarTuning(data.guitarTuning),
  );

  const [sourceMode, setSourceMode] = useState<'pdf' | 'ascii'>('pdf');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [asciiInput, setAsciiInput] = useState('');
  const [apiKeyDraft, setApiKeyDraft] = useState(data.geminiApiKey ?? '');

  const [isParsing, setIsParsing] = useState(false);
  const [progress, setProgress] = useState<PdfImportProgress | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isParsing) return;
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [isParsing]);

  const acceptPdfFile = (file: File | null) => {
    setError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setError('Please select a .pdf guitar tab file.');
      return;
    }
    setSelectedFile(file);
    if (!songTitle) setSongTitle(file.name.replace(/\.pdf$/i, ''));
  };

  const handleDropPdf = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0] ?? null;
    acceptPdfFile(file);
  };

  const handleRoleChange = (role: TabTrackRole) => {
    setTrackRole(role);
    const matched = TRACK_ROLE_OPTIONS.find((opt) => opt.value === role);
    if (matched) setTrackName(matched.defaultName);
  };

  const handleImport = async () => {
    setError(null);
    if (!getRuntimeCapabilities().isTabUploadAvailable) {
      setError('Tab upload is unavailable in the web app because Gemini PDF parsing requires the Desktop app.');
      return;
    }
    const precheckBpm = resolveImportedBpm(bpmInput);
    if ('error' in precheckBpm) {
      setError(precheckBpm.error);
      return;
    }

    if (apiKeyDraft.trim() !== (data.geminiApiKey ?? '')) {
      setGeminiApiKey(apiKeyDraft.trim());
    }

    let ascii: string;
    let parsedBars: ReturnType<typeof parseAsciiTabToBars> | null = null;
    let detectedBpm: number | undefined;
    let detectedTitle: string | undefined;
    let detectedArtist: string | undefined;
    let sourceFileName: string | undefined;

    try {
      setIsParsing(true);
      setElapsedSec(0);
      setProgress({ phase: 'encoding', message: 'Preparing upload…', logs: ['Preparing upload…'] });
      if (sourceMode === 'pdf') {
        if (!selectedFile) {
          setError('Choose a tab PDF file to upload.');
          return;
        }
        sourceFileName = selectedFile.name;
        const result = await importTabPdf(selectedFile, apiKeyDraft.trim() || undefined, setProgress);
        ascii = result.ascii;
        parsedBars = result.bars;
        detectedBpm = result.bpm;
        detectedTitle = result.title;
        detectedArtist = result.artist;
      } else {
        ascii = asciiInput.trim();
        if (!ascii) {
          setError(`Paste a ${tabTuning.stringCount}-string ASCII guitar tab.`);
          return;
        }
      }

      const resolvedBpm = resolveImportedBpm(bpmInput, detectedBpm);
      if ('error' in resolvedBpm) {
        setError(resolvedBpm.error);
        return;
      }

      const rawBars =
        parsedBars && parsedBars.length > 0 ? parsedBars : parseAsciiTabToBars(ascii, tabTuning);
      const bars = recomputeBarsMidiForTuning(rawBars, tabTuning);
      if (bars.length === 0) {
        setError(`Could not detect any ${tabTuning.stringCount}-string guitar tab bars.`);
        return;
      }

      const newTrack: TabTrack = {
        id: uid('trk'),
        name: trackName.trim() || 'Guitar Track',
        role: trackRole,
        bpm: resolvedBpm.bpm,
        tuning: tabTuning,
        rawAscii: ascii,
        bars,
        sourceFileName,
      };

      if (targetMode === 'existing') {
        const target = songs.find((s) => s.id === existingSongId);
        if (!target) {
          setError('Select an existing song to add this track to.');
          return;
        }
        const updatedSong: UploadedTabSong = {
          ...target,
          tracks: [...target.tracks, newTrack],
          updatedAt: new Date().toISOString(),
        };
        upsertTabSong(updatedSong);
        onImported(updatedSong, newTrack.id);
      } else {
        const finalTitle =
          songTitle.trim() || detectedTitle || selectedFile?.name.replace(/\.pdf$/i, '') || 'Untitled Song';
        const freshSong: UploadedTabSong = {
          id: uid('tabsong'),
          title: finalTitle,
          artist: songArtist.trim() || detectedArtist || formatTuningShortName(tabTuning),
          bpm: resolvedBpm.bpm,
          tracks: [newTrack],
          updatedAt: new Date().toISOString(),
        };
        upsertTabSong(freshSong);
        onImported(freshSong, newTrack.id);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsParsing(false);
    }
  };

  const bpmHelpId = `${idPrefix}-bpm-help`;
  const targetSongId = `${idPrefix}-target-song`;

  return (
    <ModalDialog
      open={open}
      title="Upload Tab PDF / Add Track"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon="upload_file" disabled={isParsing} onClick={() => void handleImport()}>
            {isParsing
              ? progress?.phase === 'streaming'
                ? 'Receiving Response…'
                : 'Importing…'
              : 'Import & Open Player'}
          </Button>
        </>
      }
    >
      <div className={styles.row}>
        <SegmentedControl<'new' | 'existing'>
          ariaLabel="Song destination"
          value={targetMode}
          onChange={setTargetMode}
          options={[
            { value: 'new', label: 'New Song' },
            ...(songs.length > 0 ? [{ value: 'existing' as const, label: 'Add Track to Song' }] : []),
          ]}
        />

        <SegmentedControl<'pdf' | 'ascii'>
          ariaLabel="Tab input source"
          value={sourceMode}
          onChange={setSourceMode}
          options={[
            { value: 'pdf', label: 'Upload PDF' },
            { value: 'ascii', label: 'Paste ASCII' },
          ]}
        />
      </div>

      <div className={styles.row}>
        <TabTuningControl value={tabTuning} onChange={setTabTuning} showLabel />
      </div>

      {targetMode === 'new' ? (
        <div className={styles.gridTwo}>
          <label className={styles.field}>
            <span>
              Song Title <span className={styles.optionalTag}>(optional)</span>
            </span>
            <input
              type="text"
              name="songTitle"
              value={songTitle}
              onChange={(e) => setSongTitle(e.target.value)}
              placeholder={sourceMode === 'pdf' ? 'Auto from PDF or filename' : 'e.g. Seek & Destroy'}
            />
          </label>
          <label className={styles.field}>
            <span>
              Artist <span className={styles.optionalTag}>(optional)</span>
            </span>
            <input
              type="text"
              name="songArtist"
              value={songArtist}
              onChange={(e) => setSongArtist(e.target.value)}
              placeholder={sourceMode === 'pdf' ? 'Auto from PDF' : 'e.g. Metallica'}
            />
          </label>
        </div>
      ) : (
        <div className={styles.field}>
          <label htmlFor={targetSongId}>Target Song</label>
          <select
            id={targetSongId}
            name="targetSong"
            className={styles.brandedSelect}
            value={existingSongId}
            onChange={(e) => setExistingSongId(e.target.value)}
          >
            {songs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} ({s.tracks.length} {s.tracks.length === 1 ? 'track' : 'tracks'})
              </option>
            ))}
          </select>
        </div>
      )}

      <fieldset className={styles.partFieldset}>
        <legend className={styles.partLegend}>Track Part</legend>
        <div className={styles.partGrid}>
          {TRACK_ROLE_OPTIONS.map((opt) => {
            const radioId = `${idPrefix}-role-${opt.value}`;
            return (
              <div key={opt.value} className={styles.partOption}>
                <input
                  id={radioId}
                  type="radio"
                  name={`${idPrefix}-trackRole`}
                  value={opt.value}
                  checked={trackRole === opt.value}
                  onChange={() => handleRoleChange(opt.value)}
                  className={styles.partRadio}
                />
                <label htmlFor={radioId} className={styles.partChip}>
                  <span className={`material-symbols-outlined ${styles.partChipIcon}`} aria-hidden="true">
                    {opt.icon}
                  </span>
                  <span>{opt.label}</span>
                </label>
              </div>
            );
          })}
        </div>
      </fieldset>

      <div className={styles.gridTwo}>
        <label className={styles.field}>
          <span>Track Name</span>
          <input
            type="text"
            name="trackName"
            value={trackName}
            onChange={(e) => setTrackName(e.target.value)}
          />
        </label>

        <label className={styles.field}>
          <span>
            Base BPM <span className={styles.optionalTag}>(optional)</span>
          </span>
          <input
            type="text"
            name="baseBpm"
            inputMode="numeric"
            pattern="\d{2,3}"
            value={bpmInput}
            onChange={(e) => {
              setBpmInput(e.target.value);
              if (error) setError(null);
            }}
            placeholder={sourceMode === 'pdf' ? 'Auto from PDF' : 'e.g. 140'}
            aria-describedby={bpmHelpId}
            aria-invalid={error?.includes('BPM') ? 'true' : undefined}
          />
          <span id={bpmHelpId} className={styles.fieldHint}>
            {sourceMode === 'pdf'
              ? 'Leave blank to let Gemini read tempo from the PDF (40–260).'
              : 'Optional override (40–260, defaults to 120).'}
          </span>
        </label>
      </div>

      {sourceMode === 'pdf' ? (
        <>
          <input
            ref={fileInputRef}
            type="file"
            name="tabPdf"
            accept=".pdf,application/pdf"
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              acceptPdfFile(e.target.files?.[0] ?? null);
              // Reset value so picking the same file again still triggers onChange
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className={`${styles.fileDrop} ${isDraggingFile ? styles.fileDropActive : ''}`}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFile(true);
            }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={handleDropPdf}
          >
            <span
              className={`material-symbols-outlined ${styles.fileDropIcon}`}
              aria-hidden="true"
            >
              picture_as_pdf
            </span>
            {selectedFile ? (
              <>
                <span className={styles.fileDropName}>{selectedFile.name}</span>
                <span className={styles.fileDropMeta}>
                  {(selectedFile.size / 1024).toFixed(0)} KB · Click or drop another PDF to replace
                </span>
              </>
            ) : (
              <span>Click to choose or drop a Guitar Tab PDF (.pdf)</span>
            )}
          </button>

          <label className={styles.field}>
            <span>
              Gemini API Key{' '}
              <span className={styles.optionalTag}>
                (uses {GEMINI_TAB_MODEL} for visual/scanned PDFs — stored locally only)
              </span>
            </span>
            <input
              type="password"
              name="geminiApiKey"
              autoComplete="off"
              spellCheck={false}
              value={apiKeyDraft}
              onChange={(e) => setApiKeyDraft(e.target.value)}
              placeholder="Optional: paste AIza... key for Gemini 4 Hydrogen PDF parsing"
            />
          </label>
        </>
      ) : (
        <label className={styles.field}>
          <span>6-String ASCII Guitar Tab</span>
          <textarea
            rows={8}
            name="asciiTab"
            className="mono-tabular"
            value={asciiInput}
            onChange={(e) => setAsciiInput(e.target.value)}
            placeholder={`e|----------------|\nB|----------------|\nG|----------------|\nD|--------5---7---|\nA|----3---3---5---|\nE|0-0-------------|`}
          />
        </label>
      )}

      {progress && (isParsing || error) && (
        <div className={styles.statusPanel} role="status" aria-live="polite">
          <div className={styles.statusTop}>
            <div className={styles.statusLeft}>
              <span
                className={[
                  styles.statusDot,
                  isParsing ? styles.statusDotLive : error ? styles.statusDotErr : styles.statusDotDone,
                ].join(' ')}
                aria-hidden="true"
              />
              <span className={styles.statusMessage}>{progress.message}</span>
            </div>
            <div className={`${styles.statusMeta} mono-tabular`}>
              {progress.model && <span className={styles.modelPill}>{progress.model}</span>}
              {typeof progress.charsReceived === 'number' && progress.charsReceived > 0 && (
                <span>
                  {(progress.charsReceived / 1024).toFixed(1)} KB
                  {progress.barsDetected ? ` · ~${progress.barsDetected} bars` : ''}
                </span>
              )}
              {isParsing && <span>{elapsedSec}s</span>}
            </div>
          </div>

          {progress.logs.length > 0 && (
            <ul className={`${styles.statusLog} mono-tabular`}>
              {progress.logs.slice(-4).map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      )}
    </ModalDialog>
  );
}
