import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  summarizeRoutineBlocks,
  type AvailableSongOption,
  type RoutineChatTurn,
} from '../../audio/geminiRoutinePlanner';
import { installLocalWhisperRuntime } from '../../audio/localWhisperStt';
import {
  DEFAULT_OLLAMA_BASE_URL,
  getOllamaStatus,
  planRoutineWithOllama,
  pullOllamaModel,
  RECOMMENDED_OLLAMA_MODEL,
  resolveActiveOllamaModel,
  startOllamaService,
  type OllamaStatus,
} from '../../audio/ollamaRoutinePlanner';
import { useVoiceCapture, type VoiceSttMode } from '../../audio/useVoiceCapture';
import type { Workout, WorkoutBlock } from '../../domain/types';
import { usePractice } from '../../state/store';
import { Button } from '../ui/Primitives';
import styles from './InlineVoiceBuilderBar.module.css';

export interface LiveRoutinePatch {
  readonly name: string;
  readonly description: string;
  readonly blocks: WorkoutBlock[];
  readonly voiceTranscript: string;
}

interface InlineVoiceBuilderBarProps {
  readonly activeWorkout: Workout;
  readonly songOptions: readonly AvailableSongOption[];
  readonly onApplyLivePatch: (patch: LiveRoutinePatch) => void;
}

const LIVE_SYNC_CADENCE_MS = 1800;
const MIN_WORDS_FOR_LIVE_SYNC = 3;

function formatElapsed(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

interface StatusLabelArgs {
  readonly mode: VoiceSttMode;
  readonly sttModel: string | null;
  readonly llmModel: string;
  readonly isFinalizing: boolean;
  readonly isSyncing: boolean;
  readonly syncElapsedSec: number;
  readonly setupBusyLabel: string | null;
  readonly lastSyncedLabel: string;
  readonly hasExistingBlocks: boolean;
}

function formatStatusLabel(args: StatusLabelArgs): string {
  if (args.setupBusyLabel) return args.setupBusyLabel;
  if (args.isFinalizing) return 'Finalizing local Whisper transcript and updating routine…';
  if (args.mode === 'starting') return 'Starting local Whisper speech-to-text…';
  if (args.mode === 'whisper-live') {
    const sttTag = args.sttModel ?? 'whisper-base.en';
    return args.isSyncing
      ? `Local Whisper (${sttTag}) · Updating via ${args.llmModel} (${args.syncElapsedSec}s)…`
      : `Local Whisper (${sttTag}) · Routine updates live via ${args.llmModel}`;
  }
  if (args.isSyncing) return `Updating routine via ${args.llmModel} (${args.syncElapsedSec}s)…`;
  if (args.lastSyncedLabel) return args.lastSyncedLabel;
  return args.hasExistingBlocks
    ? `Offline AI (${args.llmModel}) · Click Talk to Edit or type changes below.`
    : `Offline AI (${args.llmModel}) · Click Talk to Build — runs 100% locally.`;
}

/**
 * Fixed-height, zero-CLS live voice-to-routine bar mounted inside the Routine Builder canvas.
 * Runs 100% locally: `faster-whisper` (`base.en`) for live speech-to-text + Ollama (`qwen3:4b`)
 * with native JSON Schema enforcement for live routine building and natural-language edits.
 */
export function InlineVoiceBuilderBar({
  activeWorkout,
  songOptions,
  onApplyLivePatch,
}: InlineVoiceBuilderBarProps) {
  const navigate = useNavigate();
  const { data } = usePractice();
  const ollamaBaseUrl = data.localAi?.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL;
  const preferredModel = data.localAi?.ollamaModel || RECOMMENDED_OLLAMA_MODEL;

  const vocabularyHint = useMemo(() => {
    const names = songOptions.map((s) => s.title).slice(0, 12);
    return names.length > 0 ? `Songs: ${names.join(', ')}.` : undefined;
  }, [songOptions]);

  const voice = useVoiceCapture({ vocabularyHint });

  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);
  const [setupBusyLabel, setSetupBusyLabel] = useState<string | null>(null);
  const [manualText, setManualText] = useState('');
  const [conversationHistory, setConversationHistory] = useState<RoutineChatTurn[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncElapsedSec, setSyncElapsedSec] = useState(0);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedLabel, setLastSyncedLabel] = useState('');
  const inputId = useId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const snapshotRef = useRef<Pick<Workout, 'name' | 'blocks'> | null>(null);
  const conversationHistoryRef = useRef<readonly RoutineChatTurn[]>([]);
  const prevWorkoutIdRef = useRef(activeWorkout.id);
  const lastPlannedTextRef = useRef('');
  const inFlightRef = useRef(false);
  const syncAbortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const liveTextRef = useRef('');
  const isRecordingRef = useRef(false);
  const ollamaStatusRef = useRef<OllamaStatus | null>(null);
  const latestPropsRef = useRef({
    activeWorkout,
    songOptions,
    onApplyLivePatch,
    ollamaBaseUrl,
    preferredModel,
  });

  useEffect(() => {
    latestPropsRef.current = {
      activeWorkout,
      songOptions,
      onApplyLivePatch,
      ollamaBaseUrl,
      preferredModel,
    };
    liveTextRef.current = voice.liveTranscript;
    isRecordingRef.current = voice.isRecording;
    ollamaStatusRef.current = ollamaStatus;
    conversationHistoryRef.current = conversationHistory;
  });

  // Reset conversational context cleanly when the user switches to a different routine
  useEffect(() => {
    if (prevWorkoutIdRef.current === activeWorkout.id) return;
    prevWorkoutIdRef.current = activeWorkout.id;
    conversationHistoryRef.current = [];
    setConversationHistory([]);
    setManualText('');
    setLastSyncedLabel('');
    setSyncError(null);
  }, [activeWorkout.id]);

  useEffect(() => {
    let active = true;
    void getOllamaStatus(ollamaBaseUrl).then((status) => {
      if (active) setOllamaStatus(status);
    });
    return () => {
      active = false;
    };
  }, [ollamaBaseUrl, preferredModel]);

  // Auto-scroll the fixed-height transcript box to newest spoken words (zero box expansion)
  useEffect(() => {
    if (!voice.isRecording || !textareaRef.current) return;
    textareaRef.current.scrollTop = textareaRef.current.scrollHeight;
  }, [voice.liveTranscript, voice.isRecording]);

  useEffect(() => {
    if (!isSyncing) return;
    const started = Date.now();
    const id = window.setInterval(() => {
      setSyncElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [isSyncing]);

  useEffect(() => {
    return () => {
      syncAbortRef.current?.abort();
    };
  }, []);

  const ensureOllamaReady = useCallback(async (): Promise<{
    baseUrl: string;
    model: string;
  }> => {
    const { ollamaBaseUrl: baseUrl, preferredModel: preferred } = latestPropsRef.current;
    let status = ollamaStatusRef.current;
    if (!status || !status.running) {
      status = await getOllamaStatus(baseUrl);
      if (status.installed && !status.running) {
        status = await startOllamaService(baseUrl);
      }
      setOllamaStatus(status);
      ollamaStatusRef.current = status;
    }

    if (!status.running) {
      throw new Error(
        status.installed
          ? 'Ollama is stopped. Click Start Ollama above or open Settings.'
          : 'Ollama is not installed. Install from ollama.com or open Settings.',
      );
    }

    const activeModel = resolveActiveOllamaModel(status.models, preferred);
    if (!activeModel) {
      throw new Error(`No Ollama model installed yet. Click Pull ${preferred} above.`);
    }
    return { baseUrl: status.baseUrl, model: activeModel };
  }, []);

  const runOllamaSync = useCallback(
    async (transcript: string, isFinal: boolean) => {
      const cleanText = transcript.trim();
      if (!cleanText) return;
      if (!isFinal && inFlightRef.current) return;

      if (isFinal && syncAbortRef.current) {
        syncAbortRef.current.abort();
      }

      const controller = new AbortController();
      syncAbortRef.current = controller;
      inFlightRef.current = true;
      setIsSyncing(true);
      setSyncElapsedSec(0);
      setSyncError(null);
      const seq = ++requestSeqRef.current;
      lastPlannedTextRef.current = cleanText;

      try {
        const { baseUrl, model } = await ensureOllamaReady();
        const {
          songOptions: songs,
          onApplyLivePatch: applyPatch,
          activeWorkout: current,
        } = latestPropsRef.current;

        const result = await planRoutineWithOllama({
          baseUrl,
          model,
          availableSongs: songs,
          transcriptText: cleanText,
          existingWorkout: snapshotRef.current ?? { name: current.name, blocks: current.blocks },
          conversationHistory: conversationHistoryRef.current,
          allowEmpty: !isFinal,
          signal: controller.signal,
        });
        if (seq !== requestSeqRef.current) return;

        if (result.workout.blocks.length > 0) {
          applyPatch({
            name: result.workout.name,
            description: result.workout.description,
            blocks: result.workout.blocks,
            voiceTranscript: result.transcript || cleanText,
          });
          const secStr = (result.elapsedMs / 1000).toFixed(1);
          setLastSyncedLabel(
            `Updated ${result.workout.blocks.length} ${result.workout.blocks.length === 1 ? 'exercise' : 'exercises'} in ${secStr}s via ${result.model}.`,
          );
          if (isFinal) {
            const nextTurn: RoutineChatTurn = {
              user: result.transcript || cleanText,
              assistantSummary: summarizeRoutineBlocks(result.workout.blocks),
            };
            setConversationHistory((prev) => {
              const next = [...prev.slice(-7), nextTurn];
              conversationHistoryRef.current = next;
              return next;
            });
          }
        }
        if (isFinal && !isRecordingRef.current) {
          setManualText('');
        } else if (!isRecordingRef.current) {
          setManualText(cleanText);
        }
      } catch (err) {
        if (isAbortError(err) || seq !== requestSeqRef.current) return;
        setSyncError(err instanceof Error ? err.message : 'Could not update routine with Ollama.');
      } finally {
        if (seq === requestSeqRef.current) {
          inFlightRef.current = false;
          setIsSyncing(false);
          if (syncAbortRef.current === controller) {
            syncAbortRef.current = null;
          }
        }
      }
    },
    [ensureOllamaReady],
  );

  // Non-starving live cadence while speaking
  useEffect(() => {
    if (!voice.isRecording) return;
    const intervalId = window.setInterval(() => {
      const text = liveTextRef.current.trim();
      if (!text || text === lastPlannedTextRef.current || inFlightRef.current) return;
      const wordCount = text.split(/\s+/).filter(Boolean).length;
      if (wordCount < MIN_WORDS_FOR_LIVE_SYNC) return;
      void runOllamaSync(text, false);
    }, LIVE_SYNC_CADENCE_MS);

    return () => window.clearInterval(intervalId);
  }, [runOllamaSync, voice.isRecording]);

  const handleToggleTalk = async () => {
    setSyncError(null);
    if (!voice.isRecording) {
      syncAbortRef.current?.abort();
      snapshotRef.current = { name: activeWorkout.name, blocks: activeWorkout.blocks };
      lastPlannedTextRef.current = '';
      setManualText('');
      setLastSyncedLabel('');
      await voice.startRecording();
      return;
    }

    const { transcript } = await voice.stopRecording();
    const finalTranscript = transcript.trim();
    if (finalTranscript) {
      const latestBlocks = latestPropsRef.current.activeWorkout.blocks;
      if (finalTranscript !== lastPlannedTextRef.current || latestBlocks.length === 0) {
        setManualText(finalTranscript);
        await runOllamaSync(finalTranscript, true);
      } else {
        const completedTurn: RoutineChatTurn = {
          user: finalTranscript,
          assistantSummary: summarizeRoutineBlocks(latestBlocks),
        };
        setConversationHistory((prev) => {
          const next = [...prev.slice(-7), completedTurn];
          conversationHistoryRef.current = next;
          return next;
        });
        setManualText('');
      }
    }
    snapshotRef.current = null;
  };

  const handleApplyTypedPrompt = async () => {
    const clean = manualText.trim();
    if (!clean) return;
    snapshotRef.current = { name: activeWorkout.name, blocks: activeWorkout.blocks };
    lastPlannedTextRef.current = '';
    await runOllamaSync(clean, true);
    snapshotRef.current = null;
  };

  const handleQuickSetup = async (action: 'start-ollama' | 'pull-model' | 'install-whisper') => {
    setSyncError(null);
    try {
      if (action === 'start-ollama') {
        setSetupBusyLabel('Starting local Ollama service…');
        const next = await startOllamaService(ollamaBaseUrl);
        setOllamaStatus(next);
        if (!next.running) setSyncError(next.error ?? 'Could not start Ollama.');
      } else if (action === 'pull-model') {
        setSetupBusyLabel(`Pulling ${preferredModel} (~2.5 GB, one-time download)…`);
        const next = await pullOllamaModel(preferredModel, ollamaBaseUrl);
        setOllamaStatus(next);
      } else {
        setSetupBusyLabel('Installing local Whisper (faster-whisper)…');
        await installLocalWhisperRuntime();
        voice.clearTranscript();
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Local AI setup failed.');
    } finally {
      setSetupBusyLabel(null);
    }
  };

  const resolvedModel =
    (ollamaStatus ? resolveActiveOllamaModel(ollamaStatus.models, preferredModel) : null) ??
    preferredModel;
  const displayedText = voice.isRecording ? voice.liveTranscript : manualText;
  const activeError = syncError ?? voice.error;
  const hasExistingBlocks = activeWorkout.blocks.length > 0;
  const needsStartOllama = Boolean(ollamaStatus?.installed && !ollamaStatus.running);
  const needsPullModel = Boolean(ollamaStatus?.running && !resolveActiveOllamaModel(ollamaStatus.models, preferredModel));
  const needsInstallOllama = Boolean(ollamaStatus && !ollamaStatus.installed && !ollamaStatus.running);

  const footerHint = needsInstallOllama
    ? 'Install Ollama from ollama.com, then pull qwen3:4b in Settings for 100% offline building.'
    : needsPullModel
      ? `Click Pull ${preferredModel} above (one-time download) to translate speech into routines offline.`
      : hasExistingBlocks
        ? 'Tip: Follow up naturally — e.g. “instead of bending, do unison bend”, “make #1 20m”, or “play the solo of The Trooper”.'
        : 'Tip: Mention durations, CAGED heatmap/shapes, galloping, legato, bending, or a song from Songs.';

  return (
    <section
      className={`${styles.bar} ${voice.isRecording ? styles.barLive : ''}`}
      aria-label="Talk to Build with Local Whisper and Ollama"
    >
      <div className={styles.topRow}>
        <Button
          variant={voice.isRecording ? 'danger' : 'primary'}
          size="sm"
          className={styles.talkBtn}
          icon={voice.isRecording ? 'stop_circle' : 'mic'}
          disabled={voice.isFinalizing || voice.mode === 'starting' || Boolean(setupBusyLabel)}
          onClick={() => void handleToggleTalk()}
        >
          {voice.isRecording
            ? `Stop (${formatElapsed(voice.elapsedSec)})`
            : hasExistingBlocks
              ? 'Talk to Edit'
              : 'Talk to Build'}
        </Button>

        <div className={styles.statusCluster}>
          <div className={styles.statusLine} role="status" aria-live="polite">
            <span className={styles.statusCopy}>
              {formatStatusLabel({
                mode: voice.mode,
                sttModel: voice.activeModel,
                llmModel: resolvedModel,
                isFinalizing: voice.isFinalizing,
                isSyncing,
                syncElapsedSec,
                setupBusyLabel,
                lastSyncedLabel,
                hasExistingBlocks,
              })}
            </span>
            {voice.isRecording ? (
              <span className={styles.livePill}>
                <span className={styles.liveDot} aria-hidden="true" />
                LIVE
              </span>
            ) : isSyncing ? (
              <span className={styles.syncBadge}>Syncing…</span>
            ) : null}
          </div>

          <div className={styles.meterTrack} aria-hidden="true">
            <div
              className={`${styles.meterFill} ${voice.isRecording ? styles.meterFillLive : ''}`}
              style={{
                inlineSize: `${voice.isRecording ? Math.round(voice.micLevel * 100) : 0}%`,
              }}
            />
          </div>
        </div>

        {!voice.isRecording && !setupBusyLabel && voice.needsSttInstall ? (
          <Button
            variant="secondary"
            size="sm"
            className={styles.inlineAction}
            icon="download"
            onClick={() => void handleQuickSetup('install-whisper')}
          >
            Install Whisper
          </Button>
        ) : !voice.isRecording && !setupBusyLabel && needsStartOllama ? (
          <Button
            variant="secondary"
            size="sm"
            className={styles.inlineAction}
            icon="play_arrow"
            onClick={() => void handleQuickSetup('start-ollama')}
          >
            Start Ollama
          </Button>
        ) : !voice.isRecording && !setupBusyLabel && needsPullModel ? (
          <Button
            variant="secondary"
            size="sm"
            className={styles.inlineAction}
            icon="download"
            onClick={() => void handleQuickSetup('pull-model')}
          >
            Pull {preferredModel}
          </Button>
        ) : !voice.isRecording && !setupBusyLabel && needsInstallOllama ? (
          <Button
            variant="secondary"
            size="sm"
            className={styles.inlineAction}
            icon="settings"
            onClick={() => navigate('/settings')}
          >
            Setup AI
          </Button>
        ) : null}
      </div>

      <label htmlFor={inputId} className="sr-only">
        Live routine transcript or prompt
      </label>
      <textarea
        ref={textareaRef}
        id={inputId}
        className={`${styles.transcriptInput} ${voice.isRecording ? styles.transcriptInputLive : ''}`}
        value={displayedText}
        readOnly={voice.isRecording}
        aria-live="polite"
        onChange={(e) => setManualText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !voice.isRecording && !isSyncing) {
            e.preventDefault();
            void handleApplyTypedPrompt();
          }
        }}
        placeholder={
          voice.isRecording
            ? hasExistingBlocks
              ? 'Listening… propose edits like “make galloping 145 BPM” or “add 15m of The Trooper”.'
              : 'Listening… speak your drills, durations, BPM, key, or songs.'
            : hasExistingBlocks
              ? 'Speak with Talk to Edit or type changes here and click Apply…'
              : 'Speak with Talk to Build or type your routine here and click Apply…'
        }
      />

      <div className={styles.footerRow}>
        <div
          className={`${styles.footerSlot} ${activeError ? styles.footerSlotError : ''}`}
          role={activeError ? 'alert' : 'status'}
          title={activeError ?? footerHint}
        >
          {activeError ?? footerHint}
        </div>
        <Button
          variant="secondary"
          size="sm"
          className={styles.applyBtn}
          icon="auto_awesome"
          disabled={voice.isRecording || isSyncing || Boolean(setupBusyLabel) || !manualText.trim()}
          onClick={() => void handleApplyTypedPrompt()}
        >
          Apply
        </Button>
      </div>
    </section>
  );
}
