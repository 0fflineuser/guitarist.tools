import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  planRoutineWithGemini,
  type AvailableSongOption,
} from '../../audio/geminiRoutinePlanner';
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

function formatStatusLabel(
  mode: VoiceSttMode,
  activeModel: string | null,
  isFinalizing: boolean,
  isSyncing: boolean,
  syncElapsedSec: number,
  lastSyncedLabel: string,
  hasExistingBlocks: boolean,
): string {
  if (isFinalizing) return 'Finalizing speech and updating routine…';
  if (mode === 'connecting') return 'Connecting to Gemini Live speech-to-text…';
  if (mode === 'live-ws' || mode === 'rolling-wav') {
    const modelTag = activeModel ?? (mode === 'live-ws' ? 'gemini-3.8-live' : 'gemini-3.8-flash');
    return isSyncing
      ? `Live STT (${modelTag}) · Updating routine (${syncElapsedSec}s)…`
      : `Live STT (${modelTag}) · Routine updates live as you speak`;
  }
  if (isSyncing) return `Updating routine with Gemini (${syncElapsedSec}s)…`;
  if (lastSyncedLabel) return lastSyncedLabel;
  return hasExistingBlocks
    ? 'Click Talk to Edit to modify this routine by voice (e.g. change BPM, add, remove, or reorder).'
    : 'Click Talk to Build and speak your routine — exercises appear live below.';
}

/**
 * Inline live voice-to-routine bar mounted directly inside the Routine Builder canvas.
 * Streams active speech-to-text while talking and updates the routine via Gemini on a non-starving cadence.
 */
export function InlineVoiceBuilderBar({
  activeWorkout,
  songOptions,
  onApplyLivePatch,
}: InlineVoiceBuilderBarProps) {
  const navigate = useNavigate();
  const { data } = usePractice();
  const apiKey = data.geminiApiKey?.trim() ?? '';
  const hasApiKey = apiKey.length > 0;
  const voice = useVoiceCapture(apiKey);

  const [manualText, setManualText] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncElapsedSec, setSyncElapsedSec] = useState(0);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedLabel, setLastSyncedLabel] = useState('');
  const [showTextBox, setShowTextBox] = useState(false);
  const inputId = useId();

  const snapshotRef = useRef<Pick<Workout, 'name' | 'blocks'> | null>(null);
  const lastPlannedTextRef = useRef('');
  const inFlightRef = useRef(false);
  const syncAbortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const liveStreamTextRef = useRef('');
  const isRecordingRef = useRef(false);

  const latestPropsRef = useRef({ activeWorkout, songOptions, onApplyLivePatch, apiKey });

  const liveStreamText = [voice.liveTranscript, voice.interimTranscript]
    .filter(Boolean)
    .join(' ')
    .trim();

  useEffect(() => {
    latestPropsRef.current = { activeWorkout, songOptions, onApplyLivePatch, apiKey };
    liveStreamTextRef.current = liveStreamText;
    isRecordingRef.current = voice.isRecording;
  });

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

  const displayedText = voice.isRecording ? liveStreamText : manualText;

  const runGeminiSync = useCallback(
    async (transcript: string, audioBlob: Blob | null, isFinal: boolean) => {
      const cleanText = transcript.trim();
      const {
        apiKey: key,
        songOptions: songs,
        onApplyLivePatch: applyPatch,
        activeWorkout: current,
      } = latestPropsRef.current;

      if (!key) {
        setSyncError('Add your Gemini API key in Settings first.');
        return;
      }
      if (!cleanText && (!audioBlob || audioBlob.size === 0)) return;
      if (!isFinal && inFlightRef.current) return;

      // On final stop/apply, abort any slow interim request so the authoritative final pass runs immediately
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
      if (cleanText) lastPlannedTextRef.current = cleanText;

      try {
        const result = await planRoutineWithGemini({
          apiKey: key,
          availableSongs: songs,
          transcriptText: cleanText || undefined,
          audioBlob: cleanText ? null : audioBlob,
          existingWorkout: snapshotRef.current ?? { name: current.name, blocks: current.blocks },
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
        }
        if (result.transcript && !isRecordingRef.current) {
          setManualText(result.transcript);
        }
      } catch (err) {
        if (isAbortError(err) || seq !== requestSeqRef.current) return;
        setSyncError(err instanceof Error ? err.message : 'Could not update routine with Gemini.');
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
    [],
  );

  // Non-starving live cadence: checks every 1.8s while speaking so continuous speech still triggers live updates
  useEffect(() => {
    if (!voice.isRecording || !hasApiKey) return;
    const intervalId = window.setInterval(() => {
      const text = liveStreamTextRef.current;
      if (!text || text === lastPlannedTextRef.current || inFlightRef.current) return;
      const wordCount = text.split(/\s+/).filter(Boolean).length;
      if (wordCount < MIN_WORDS_FOR_LIVE_SYNC) return;
      void runGeminiSync(text, null, false);
    }, LIVE_SYNC_CADENCE_MS);

    return () => window.clearInterval(intervalId);
  }, [hasApiKey, runGeminiSync, voice.isRecording]);

  const handleToggleTalk = async () => {
    setSyncError(null);
    if (!voice.isRecording) {
      syncAbortRef.current?.abort();
      snapshotRef.current = {
        name: activeWorkout.name,
        blocks: activeWorkout.blocks,
      };
      lastPlannedTextRef.current = '';
      setManualText('');
      setLastSyncedLabel('');
      setShowTextBox(true);
      await voice.startRecording();
      return;
    }

    const { audioBlob, transcript } = await voice.stopRecording();
    const finalTranscript = transcript.trim();
    if (finalTranscript) {
      setManualText(finalTranscript);
    }

    if (finalTranscript && finalTranscript !== lastPlannedTextRef.current) {
      await runGeminiSync(finalTranscript, null, true);
    } else if (!finalTranscript && audioBlob && audioBlob.size > 44) {
      await runGeminiSync('', audioBlob, true);
    } else if (finalTranscript && activeWorkout.blocks.length === 0) {
      await runGeminiSync(finalTranscript, null, true);
    }
    snapshotRef.current = null;
  };

  const handleApplyTypedPrompt = async () => {
    const clean = manualText.trim();
    if (!clean) return;
    snapshotRef.current = {
      name: activeWorkout.name,
      blocks: activeWorkout.blocks,
    };
    lastPlannedTextRef.current = '';
    await runGeminiSync(clean, null, true);
    snapshotRef.current = null;
  };

  const activeError = syncError ?? voice.error;
  const hasExistingBlocks = activeWorkout.blocks.length > 0;

  return (
    <section
      className={`${styles.bar} ${voice.isRecording ? styles.barLive : ''}`}
      aria-label="Talk to Build with Gemini"
    >
      {!hasApiKey ? (
        <div className={styles.missingKeyRow}>
          <span>Add your Gemini API key in Settings to enable Talk to Build.</span>
          <Button
            variant="secondary"
            size="sm"
            icon="settings"
            onClick={() => navigate('/settings')}
          >
            Open Settings
          </Button>
        </div>
      ) : (
        <>
          <div className={styles.topRow}>
            <Button
              variant={voice.isRecording ? 'danger' : 'primary'}
              size="sm"
              icon={voice.isRecording ? 'stop_circle' : 'mic'}
              disabled={voice.isFinalizing}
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
                <span>
                  {formatStatusLabel(
                    voice.mode,
                    voice.activeModel,
                    voice.isFinalizing,
                    isSyncing,
                    syncElapsedSec,
                    lastSyncedLabel,
                    hasExistingBlocks,
                  )}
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

              {voice.isRecording && (
                <div className={styles.meterTrack} aria-hidden="true">
                  <div
                    className={`${styles.meterFill} ${styles.meterFillLive}`}
                    style={{ inlineSize: `${Math.round(voice.micLevel * 100)}%` }}
                  />
                </div>
              )}
            </div>

            {!voice.isRecording && (
              <Button
                variant="ghost"
                size="sm"
                icon={showTextBox ? 'expand_less' : 'keyboard'}
                onClick={() => setShowTextBox((v) => !v)}
              >
                {showTextBox ? 'Hide Prompt' : 'Type'}
              </Button>
            )}
          </div>

          {(voice.isRecording || showTextBox) && (
            <div className={styles.transcriptRow}>
              <label htmlFor={inputId} className="sr-only">
                Live routine transcript or prompt
              </label>
              <textarea
                id={inputId}
                rows={2}
                className={`${styles.transcriptInput} ${voice.isRecording ? styles.transcriptInputLive : ''}`}
                value={displayedText}
                readOnly={voice.isRecording}
                aria-live="polite"
                onChange={(e) => setManualText(e.target.value)}
                placeholder={
                  voice.isRecording
                    ? hasExistingBlocks
                      ? 'Listening… propose edits like “make galloping 145 BPM”, “add 15m of The Trooper”, or “remove bending”.'
                      : 'Listening… speak your drills, durations, BPM, key, or songs — the routine updates live below.'
                    : hasExistingBlocks
                      ? 'Propose edits in plain English (e.g. “change gallop to 145 BPM, remove bending, add 15m The Trooper at 80%”)…'
                      : 'Type or edit instructions (e.g. “10m CAGED heatmap in A minor, 10m galloping at 130 BPM, 15m The Trooper at 85%”)…'
                }
              />
              {!voice.isRecording && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="auto_awesome"
                  disabled={isSyncing || !manualText.trim()}
                  onClick={() => void handleApplyTypedPrompt()}
                >
                  Apply
                </Button>
              )}
            </div>
          )}

          {activeError && (
            <div className={styles.errorText} role="alert">
              {activeError}
            </div>
          )}
        </>
      )}
    </section>
  );
}
