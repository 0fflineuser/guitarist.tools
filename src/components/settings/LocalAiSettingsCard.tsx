import { useCallback, useEffect, useId, useState } from 'react';
import { subscribeModelDownloadProgress } from '../../audio/localModelsApi';
import {
  fetchLocalSttStatus,
  installLocalWhisperRuntime,
  prepareLocalWhisperModel,
  type LocalSttStatus,
} from '../../audio/localWhisperStt';
import {
  DEFAULT_OLLAMA_BASE_URL,
  getOllamaStatus,
  pullOllamaModel,
  RECOMMENDED_OLLAMA_MODEL,
  startOllamaService,
  subscribeOllamaPullProgress,
  type OllamaPullProgress,
  type OllamaStatus,
} from '../../audio/ollamaRoutinePlanner';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { usePractice } from '../../state/store';
import { showAppToast } from '../ui/AppToast';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from '../../pages/SettingsPage.module.css';

const WHISPER_SIZE_LABEL = '~145 MB';

const SUGGESTED_MODELS = [
  { id: 'qwen3:4b', size: '~2.5 GB', totalWithWhisper: '~2.65 GB', label: 'qwen3:4b (~2.5 GB · Recommended — fast & accurate)' },
  { id: 'qwen2.5:3b', size: '~1.9 GB', totalWithWhisper: '~2.05 GB', label: 'qwen2.5:3b (~1.9 GB · Ultra-lightweight)' },
  { id: 'llama3.2:3b', size: '~2.0 GB', totalWithWhisper: '~2.15 GB', label: 'llama3.2:3b (~2.0 GB · Fast general edge model)' },
] as const;

function getModelSizeInfo(modelId: string): { size: string; totalWithWhisper: string } {
  const found = SUGGESTED_MODELS.find((m) => m.id === modelId);
  return found
    ? { size: found.size, totalWithWhisper: found.totalWithWhisper }
    : { size: '~2–3 GB', totalWithWhisper: '~2.2–3.2 GB' };
}

function isModelInstalled(installedModels: readonly string[], modelName: string): boolean {
  const lower = modelName.toLowerCase();
  return installedModels.some(
    (m) => m.toLowerCase() === lower || m.toLowerCase() === `${lower}:latest`,
  );
}

function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  if (bytes >= 1_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} KB`;
  return `${bytes} B`;
}

function formatPullPhase(rawStatus: string): string {
  const lower = rawStatus.toLowerCase();
  if (lower.startsWith('pulling manifest')) return 'Fetching model manifest…';
  if (lower.startsWith('pulling ')) return 'Downloading model weights…';
  if (lower.includes('verifying')) return 'Verifying integrity checksum…';
  if (lower.includes('writing')) return 'Finalizing model files…';
  if (lower === 'success') return 'Download complete!';
  return rawStatus;
}

/**
 * Opt-in "Smart speech to text features" setting card.
 * When enabled, automatically downloads local Whisper (`base.en`, ~145 MB) + the selected
 * Ollama model (`qwen3:4b`, ~2.5 GB default) with live progress telemetry.
 */
export function LocalAiSettingsCard() {
  const { data, updateLocalAiPrefs } = usePractice();
  const { isDesktopApp } = getRuntimeCapabilities();
  const enabled = Boolean(data.localAi.speechToRoutineEnabled);

  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);
  const [sttStatus, setSttStatus] = useState<LocalSttStatus | null>(null);
  const [urlDraft, setUrlDraft] = useState(data.localAi.ollamaBaseUrl);
  const [setupProgress, setSetupProgress] = useState<string | null>(null);
  const [pullProgress, setPullProgress] = useState<OllamaPullProgress | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [isStartingOllama, setIsStartingOllama] = useState(false);
  const [isPullingModel, setIsPullingModel] = useState(false);
  const [isInstallingStt, setIsInstallingStt] = useState(false);

  const urlId = useId();
  const modelId = useId();
  const switchId = useId();

  const refreshStatuses = useCallback(async () => {
    const [ollama, stt] = await Promise.all([
      getOllamaStatus(data.localAi.ollamaBaseUrl),
      fetchLocalSttStatus(false),
    ]);
    setOllamaStatus(ollama);
    setSttStatus(stt);
    return { ollama, stt };
  }, [data.localAi.ollamaBaseUrl]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      getOllamaStatus(data.localAi.ollamaBaseUrl),
      fetchLocalSttStatus(false),
    ]).then(([ollama, stt]) => {
      if (!active) return;
      setOllamaStatus(ollama);
      setSttStatus(stt);
    });
    return () => {
      active = false;
    };
  }, [data.localAi.ollamaBaseUrl]);

  // Listen to live pull progress from both bundled GGUF downloader and external Ollama
  useEffect(() => {
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    void subscribeOllamaPullProgress((prog) => {
      if (!disposed) setPullProgress(prog);
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });
    void subscribeModelDownloadProgress((prog) => {
      if (!disposed && prog.id !== 'studio-runtime-pack') {
        setPullProgress({
          model: prog.id,
          status: prog.status,
          completed: prog.completed,
          total: prog.total,
          percent: prog.percent,
        });
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });
    return () => {
      disposed = true;
      for (const fn of unlisteners) fn();
    };
  }, []);

  const runFullModelDownload = useCallback(
    async (targetModel: string) => {
      setSetupError(null);
      setPullProgress(null);
      if (!isDesktopApp) {
        setSetupProgress(null);
        return;
      }

      try {
        // Step 1: Whisper runtime + base.en weights (~145 MB)
        setSetupProgress(`Step 1/2: Preparing Whisper base.en (${WHISPER_SIZE_LABEL})…`);
        let stt = await fetchLocalSttStatus(true);
        if (!stt.available) {
          setSetupProgress('Step 1/2: Installing local Whisper runtime (faster-whisper)…');
          await installLocalWhisperRuntime();
        }
        if (!stt.loaded) {
          setSetupProgress(`Step 1/2: Downloading Whisper base.en (${WHISPER_SIZE_LABEL})…`);
          stt = await prepareLocalWhisperModel();
        }
        setSttStatus(stt);

        // Step 2: Ollama service + routine translation model (~2.5 GB)
        const modelSize = getModelSizeInfo(targetModel).size;
        setSetupProgress(`Step 2/2: Checking local Ollama & ${targetModel} (${modelSize})…`);
        let ollama = await getOllamaStatus(data.localAi.ollamaBaseUrl);
        setOllamaStatus(ollama);
        if (!ollama.installed && !ollama.running) {
          setSetupError(
            `Whisper is ready, but Ollama is not installed yet. Install Ollama from ollama.com, then click Download ${targetModel} (${modelSize}).`,
          );
          return;
        }
        if (!ollama.running) {
          setSetupProgress('Step 2/2: Starting local Ollama service…');
          ollama = await startOllamaService(data.localAi.ollamaBaseUrl);
          setOllamaStatus(ollama);
        }
        if (!isModelInstalled(ollama.models, targetModel)) {
          setIsPullingModel(true);
          setSetupProgress(`Step 2/2: Downloading ${targetModel} (${modelSize}) via Ollama`);
          try {
            ollama = await pullOllamaModel(targetModel, data.localAi.ollamaBaseUrl);
          } finally {
            setIsPullingModel(false);
          }
        }
        setOllamaStatus(ollama);
        showAppToast({
          tone: 'success',
          message: `Smart speech to text features are ready (${targetModel} + Whisper base.en).`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Model download failed.';
        setSetupError(msg);
        showAppToast({ tone: 'danger', message: msg });
      } finally {
        setSetupProgress(null);
        setPullProgress(null);
      }
    },
    [data.localAi.ollamaBaseUrl, isDesktopApp],
  );

  const handleToggleSpeechToRoutine = () => {
    const nextEnabled = !enabled;
    setSetupError(null);
    updateLocalAiPrefs({ speechToRoutineEnabled: nextEnabled });
    if (nextEnabled) {
      void runFullModelDownload(data.localAi.ollamaModel);
    }
  };

  const handleStartOllama = async () => {
    setIsStartingOllama(true);
    setSetupError(null);
    try {
      const next = await startOllamaService(data.localAi.ollamaBaseUrl);
      setOllamaStatus(next);
      showAppToast({ tone: 'success', message: 'Local Ollama service is running.' });
    } catch (err) {
      showAppToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'Could not start Ollama.',
      });
    } finally {
      setIsStartingOllama(false);
    }
  };

  const handlePullModel = async (modelToPull: string) => {
    setIsPullingModel(true);
    setPullProgress(null);
    setSetupError(null);
    const size = getModelSizeInfo(modelToPull).size;
    setSetupProgress(`Downloading ${modelToPull} (${size}) via Ollama`);
    try {
      const next = await pullOllamaModel(modelToPull, data.localAi.ollamaBaseUrl);
      setOllamaStatus(next);
      updateLocalAiPrefs({ ollamaModel: modelToPull });
      showAppToast({ tone: 'success', message: `${modelToPull} is ready locally!` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Could not pull ${modelToPull}.`;
      setSetupError(msg);
      showAppToast({ tone: 'danger', message: msg });
    } finally {
      setIsPullingModel(false);
      setSetupProgress(null);
      setPullProgress(null);
    }
  };

  const handleInstallWhisper = async () => {
    setIsInstallingStt(true);
    setSetupError(null);
    setSetupProgress(`Downloading Whisper base.en (${WHISPER_SIZE_LABEL})…`);
    try {
      await installLocalWhisperRuntime();
      const next = await prepareLocalWhisperModel();
      setSttStatus(next);
      showAppToast({ tone: 'success', message: 'Local Whisper (base.en) is downloaded and ready!' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not prepare local Whisper.';
      setSetupError(msg);
      showAppToast({ tone: 'danger', message: msg });
    } finally {
      setIsInstallingStt(false);
      setSetupProgress(null);
    }
  };

  const installedModels = ollamaStatus?.models ?? [];
  const selectedModel = data.localAi.ollamaModel;
  const { size: selectedModelSize, totalWithWhisper } = getModelSizeInfo(selectedModel);
  const hasSelectedInstalled = isModelInstalled(installedModels, selectedModel);
  const isBusy = Boolean(setupProgress) || isStartingOllama || isPullingModel || isInstallingStt;

  const modelChoices = Array.from(
    new Set([
      selectedModel,
      RECOMMENDED_OLLAMA_MODEL,
      ...SUGGESTED_MODELS.map((s) => s.id),
      ...installedModels,
    ]),
  );

  const ollamaBadgeTone =
    isPullingModel
      ? 'info'
      : ollamaStatus?.running && hasSelectedInstalled
        ? 'success'
        : 'neutral';

  const ollamaBadgeText = isPullingModel
    ? pullProgress?.percent !== null && pullProgress?.percent !== undefined
      ? `Downloading ${pullProgress.percent}%`
      : 'Downloading…'
    : ollamaStatus?.running
      ? hasSelectedInstalled
        ? 'Ready'
        : 'Model Not Downloaded'
      : ollamaStatus?.installed
        ? 'Stopped'
        : 'Not Installed';

  const progressPercent = pullProgress?.percent ?? null;
  const progressMetaText =
    pullProgress && pullProgress.total > 0
      ? `${progressPercent ?? 0}% · ${formatBytes(pullProgress.completed)} / ${formatBytes(pullProgress.total)}`
      : pullProgress?.status
        ? formatPullPhase(pullProgress.status)
        : 'Working…';

  return (
    <Card className={styles.section}>
      <div className={styles.rowBetween}>
        <div>
          <h2 className={styles.sectionTitle}>Smart speech to text features</h2>
          <p className={styles.sectionSub}>
            Speak naturally in Builder to create and edit practice routines hands-free — mention
            drills, durations, BPMs, keys, or songs from your library and watch the routine assemble
            live. When disabled, Builder stays in fast manual drag-and-drop mode.
          </p>
        </div>

        <label htmlFor={switchId} className={styles.toggleControl}>
          <span>{enabled ? 'Enabled' : 'Disabled'}</span>
          <button
            id={switchId}
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Enable smart speech to text features"
            disabled={isBusy}
            className={`${styles.switchBtn} ${enabled ? styles.switchBtnOn : ''}`}
            onClick={handleToggleSpeechToRoutine}
          >
            <span className={styles.switchThumb} aria-hidden="true" />
          </button>
        </label>
      </div>

      <div className={styles.downloadNotice}>
        <strong>What this enables &amp; trade-offs:</strong>
        <ul className={styles.tradeoffList}>
          <li>
            <strong>One-time download ({totalWithWhisper} total):</strong> downloads{' '}
            <strong>
              Whisper <code>base.en</code> ({WHISPER_SIZE_LABEL})
            </strong>{' '}
            for live speech-to-text and{' '}
            <strong>
              Ollama <code>{selectedModel}</code> ({selectedModelSize})
            </strong>{' '}
            to translate speech into structured routines.
          </li>
          <li>
            <strong>100% private &amp; offline:</strong> runs entirely on your computer with no cloud
            API keys, subscription, or rate limits.
          </li>
          <li>
            <strong>Local resource trade-off:</strong> uses ~3–4 GB of RAM while generating routines
            and takes ~1–4s per update depending on your CPU/GPU. Leave disabled if you want zero
            model downloads and manual drag-and-drop editing only.
          </li>
        </ul>
      </div>

      {enabled && (
        <>
          <div className={styles.rowBetween}>
            <div className={styles.btnGroup}>
              {isDesktopApp && (
                <Badge tone={sttStatus?.available ? 'success' : 'neutral'}>
                  Whisper base.en ({WHISPER_SIZE_LABEL}):{' '}
                  {sttStatus?.loaded ? 'Loaded' : sttStatus?.available ? 'Ready' : 'Not Installed'}
                </Badge>
              )}
              <Badge tone={ollamaBadgeTone}>
                {ollamaStatus?.engine === 'llama-server' ? 'Built-In Local AI' : 'Ollama'} ({selectedModel} ·{' '}
                {selectedModelSize}): {ollamaBadgeText}
              </Badge>
            </div>
          </div>

          {setupProgress && (
            <div className={styles.progressCard} role="status" aria-live="polite">
              <div className={styles.progressHead}>
                <span>{setupProgress}</span>
                <span className={styles.progressMeta}>{progressMetaText}</span>
              </div>
              <div
                className={styles.progressTrack}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progressPercent ?? undefined}
                aria-label="Local AI model download progress"
              >
                <div
                  className={`${styles.progressFill} ${progressPercent === null ? styles.progressFillIndeterminate : ''}`}
                  style={progressPercent !== null ? { inlineSize: `${progressPercent}%` } : undefined}
                />
              </div>
            </div>
          )}

          {setupError && (
            <div className={`${styles.banner} ${styles.banner_danger}`} role="alert">
              {setupError}
            </div>
          )}

          <div className={styles.audioGrid}>
            <label htmlFor={modelId} className={styles.audioField}>
              <span>Routine Model (Ollama)</span>
              <select
                id={modelId}
                value={selectedModel}
                disabled={isBusy}
                onChange={(e) => updateLocalAiPrefs({ ollamaModel: e.target.value })}
              >
                {modelChoices.map((modelName) => {
                  const suggested = SUGGESTED_MODELS.find((s) => s.id === modelName);
                  const installed = isModelInstalled(installedModels, modelName);
                  const label = suggested
                    ? `${suggested.label}${installed ? ' · Downloaded' : ''}`
                    : `${modelName}${installed ? ' · Downloaded' : ''}`;
                  return (
                    <option key={modelName} value={modelName}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </label>

            <label htmlFor={urlId} className={styles.audioField}>
              <span>Ollama Local URL</span>
              <input
                id={urlId}
                type="text"
                value={urlDraft}
                disabled={isBusy}
                onChange={(e) => setUrlDraft(e.target.value)}
                onBlur={() =>
                  updateLocalAiPrefs({ ollamaBaseUrl: urlDraft.trim() || DEFAULT_OLLAMA_BASE_URL })
                }
                placeholder={DEFAULT_OLLAMA_BASE_URL}
                className="mono-tabular"
              />
            </label>
          </div>

          {!isBusy && (
            <div className={styles.rowBetween}>
              <span className={styles.sectionSub}>
                {ollamaStatus?.running
                  ? hasSelectedInstalled
                    ? `Ready locally with ${selectedModel} (${installedModels.length} ${installedModels.length === 1 ? 'model' : 'models'} installed).`
                    : `${selectedModel} (${selectedModelSize}) is not downloaded yet.`
                  : ollamaStatus?.error ?? 'Start Ollama locally to build & edit routines by voice.'}
              </span>

              <div className={styles.btnGroup}>
                {isDesktopApp && !ollamaStatus?.running && ollamaStatus?.installed && (
                  <Button
                    variant="primary"
                    size="sm"
                    icon="play_arrow"
                    onClick={() => void handleStartOllama()}
                  >
                    Start Ollama
                  </Button>
                )}
                {isDesktopApp && !hasSelectedInstalled && ollamaStatus?.installed && (
                  <Button
                    variant="primary"
                    size="sm"
                    icon="download"
                    onClick={() => void handlePullModel(selectedModel)}
                  >
                    Download {selectedModel} ({selectedModelSize})
                  </Button>
                )}
                {isDesktopApp && !sttStatus?.available && (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="mic"
                    onClick={() => void handleInstallWhisper()}
                  >
                    Download Whisper ({WHISPER_SIZE_LABEL})
                  </Button>
                )}
                <Button variant="ghost" size="sm" icon="refresh" onClick={() => void refreshStatuses()}>
                  Refresh
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
