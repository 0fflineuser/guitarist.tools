import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ensureLocalSttApiUrl,
  fetchLocalSttStatus,
  transcribeWithLocalWhisper,
} from './localWhisperStt';
import {
  computePcmPeak,
  downsampleFloat32ToInt16Pcm,
  encodeInt16PcmToWavBlob,
  GEMINI_PCM_SAMPLE_RATE,
} from './pcmAudioEncoder';

export type VoiceSttMode = 'idle' | 'starting' | 'whisper-live';

const WHISPER_SAMPLE_RATE = GEMINI_PCM_SAMPLE_RATE; // 16 kHz mono PCM
const ROLLING_POLL_MS = 1300;
const MIN_VOICE_PEAK_THRESHOLD = 0.015;

const PCM_WORKLET_SOURCE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(2048);
    this.offset = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    let src = 0;
    while (src < channel.length) {
      const copyCount = Math.min(channel.length - src, this.buffer.length - this.offset);
      this.buffer.set(channel.subarray(src, src + copyCount), this.offset);
      this.offset += copyCount;
      src += copyCount;
      if (this.offset >= this.buffer.length) {
        const chunk = this.buffer.slice(0);
        this.port.postMessage(chunk, [chunk.buffer]);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('gt-pcm-capture', PcmCaptureProcessor);
`;

export interface UseVoiceCaptureOptions {
  readonly vocabularyHint?: string;
}

export interface VoiceCaptureState {
  readonly isRecording: boolean;
  readonly isFinalizing: boolean;
  readonly mode: VoiceSttMode;
  readonly activeModel: string | null;
  readonly elapsedSec: number;
  readonly micLevel: number;
  readonly liveTranscript: string;
  readonly error: string | null;
  readonly needsSttInstall: boolean;
  readonly startRecording: () => Promise<void>;
  readonly stopRecording: () => Promise<{ audioBlob: Blob | null; transcript: string }>;
  readonly clearTranscript: () => void;
}

interface AudioCaptureHandles {
  stream: MediaStream;
  ctx: AudioContext;
  workletNode: AudioWorkletNode | null;
  scriptNode: ScriptProcessorNode | null;
  workletUrl: string | null;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

async function createPcmCaptureGraph(
  onSamples: (samples: Float32Array, sampleRate: number) => void,
): Promise<AudioCaptureHandles> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  });

  const ctx = new AudioContext();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  const source = ctx.createMediaStreamSource(stream);
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;
  silentGain.connect(ctx.destination);

  let workletNode: AudioWorkletNode | null = null;
  let scriptNode: ScriptProcessorNode | null = null;
  let workletUrl: string | null = null;

  if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    try {
      workletUrl = URL.createObjectURL(
        new Blob([PCM_WORKLET_SOURCE], { type: 'application/javascript' }),
      );
      await ctx.audioWorklet.addModule(workletUrl);
      workletNode = new AudioWorkletNode(ctx, 'gt-pcm-capture');
      workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (event.data instanceof Float32Array) {
          onSamples(event.data, ctx.sampleRate);
        }
      };
      source.connect(workletNode);
      workletNode.connect(silentGain);
    } catch {
      if (workletUrl) {
        URL.revokeObjectURL(workletUrl);
        workletUrl = null;
      }
      workletNode = null;
    }
  }

  if (!workletNode) {
    scriptNode = ctx.createScriptProcessor(4096, 1, 1);
    scriptNode.onaudioprocess = (event) => {
      onSamples(new Float32Array(event.inputBuffer.getChannelData(0)), ctx.sampleRate);
    };
    source.connect(scriptNode);
    scriptNode.connect(silentGain);
  }

  return { stream, ctx, workletNode, scriptNode, workletUrl };
}

function releaseAudioCaptureGraph(handles: AudioCaptureHandles | null): void {
  if (!handles) return;
  if (handles.workletNode) {
    handles.workletNode.port.onmessage = null;
    handles.workletNode.disconnect();
  }
  if (handles.scriptNode) {
    handles.scriptNode.onaudioprocess = null;
    handles.scriptNode.disconnect();
  }
  if (handles.workletUrl) {
    URL.revokeObjectURL(handles.workletUrl);
  }
  void handles.ctx.close().catch(() => {});
  handles.stream.getTracks().forEach((track) => track.stop());
}

/**
 * 100% local offline live voice-to-text hook powered by 16 kHz Web Audio PCM
 * and `faster-whisper` (`base.en` int8) running in the local `tracks-engine` sidecar.
 * Streams rolling WAV snapshots every ~1.3s while speaking and runs one final flush on Stop.
 */
export function useVoiceCapture(options: UseVoiceCaptureOptions = {}): VoiceCaptureState {
  const [isRecording, setIsRecording] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [mode, setMode] = useState<VoiceSttMode>('idle');
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [needsSttInstall, setNeedsSttInstall] = useState(false);

  const handlesRef = useRef<AudioCaptureHandles | null>(null);
  const apiBaseUrlRef = useRef<string | null>(null);
  const pcmChunksRef = useRef<Int16Array[]>([]);
  const timerRef = useRef<number | null>(null);
  const rollingTimerRef = useRef<number | null>(null);
  const rollingAbortRef = useRef<AbortController | null>(null);
  const rollingInFlightRef = useRef(false);
  const lastTranscribedCountRef = useRef(0);
  const sawSpeechSinceLastPollRef = useRef(false);
  const liveTextRef = useRef('');
  const isRecordingRef = useRef(false);
  const vocabularyHintRef = useRef(options.vocabularyHint ?? '');

  useEffect(() => {
    vocabularyHintRef.current = options.vocabularyHint ?? '';
  }, [options.vocabularyHint]);

  const stopRollingLoop = useCallback(() => {
    if (rollingTimerRef.current !== null) {
      window.clearInterval(rollingTimerRef.current);
      rollingTimerRef.current = null;
    }
    rollingAbortRef.current?.abort();
    rollingAbortRef.current = null;
    rollingInFlightRef.current = false;
  }, []);

  const cleanupHardware = useCallback(() => {
    isRecordingRef.current = false;
    stopRollingLoop();
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    releaseAudioCaptureGraph(handlesRef.current);
    handlesRef.current = null;
    setMicLevel(0);
    setIsRecording(false);
  }, [stopRollingLoop]);

  useEffect(() => cleanupHardware, [cleanupHardware]);

  const handleFloatChunk = useCallback((samples: Float32Array, sampleRate: number) => {
    if (!isRecordingRef.current) return;
    const peak = computePcmPeak(samples);
    setMicLevel(Math.min(1, peak * 3.0));
    if (peak >= MIN_VOICE_PEAK_THRESHOLD) {
      sawSpeechSinceLastPollRef.current = true;
    }
    const pcm16 = downsampleFloat32ToInt16Pcm(samples, sampleRate, WHISPER_SAMPLE_RATE);
    if (pcm16.length > 0) {
      pcmChunksRef.current.push(pcm16);
    }
  }, []);

  const startRollingWhisperLoop = useCallback((apiBaseUrl: string) => {
    const runSnapshot = async () => {
      if (!isRecordingRef.current || rollingInFlightRef.current) return;
      const chunkCount = pcmChunksRef.current.length;
      if (chunkCount === 0 || chunkCount === lastTranscribedCountRef.current) return;
      if (!sawSpeechSinceLastPollRef.current) return;

      rollingInFlightRef.current = true;
      sawSpeechSinceLastPollRef.current = false;
      const snapshot = pcmChunksRef.current.slice();
      lastTranscribedCountRef.current = snapshot.length;
      const controller = new AbortController();
      rollingAbortRef.current = controller;

      try {
        const wavBlob = encodeInt16PcmToWavBlob(snapshot, WHISPER_SAMPLE_RATE);
        const result = await transcribeWithLocalWhisper({
          apiBaseUrl,
          audioBlob: wavBlob,
          prompt: vocabularyHintRef.current,
          signal: controller.signal,
        });
        if (isRecordingRef.current && result.transcript) {
          liveTextRef.current = result.transcript;
          setLiveTranscript(result.transcript);
          setActiveModel(result.model);
          setError(null);
        }
      } catch (err) {
        if (isAbortError(err) || !isRecordingRef.current) return;
        setError(err instanceof Error ? err.message : 'Local Whisper transcription failed.');
      } finally {
        if (rollingAbortRef.current === controller) {
          rollingAbortRef.current = null;
        }
        rollingInFlightRef.current = false;
      }
    };

    rollingTimerRef.current = window.setInterval(() => {
      void runSnapshot();
    }, ROLLING_POLL_MS);
  }, []);

  const startRecording = useCallback(async () => {
    setError(null);
    setNeedsSttInstall(false);
    liveTextRef.current = '';
    setLiveTranscript('');
    setElapsedSec(0);
    setActiveModel(null);
    pcmChunksRef.current = [];
    lastTranscribedCountRef.current = 0;
    sawSpeechSinceLastPollRef.current = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone capture is unavailable here. Type your routine below instead.');
      return;
    }

    setMode('starting');
    try {
      const apiBaseUrl = await ensureLocalSttApiUrl(true);
      const status = await fetchLocalSttStatus(false);
      if (!status.available) {
        setNeedsSttInstall(true);
        setMode('idle');
        setError('Local Whisper is not installed yet. Click Install Whisper or open Settings.');
        return;
      }

      apiBaseUrlRef.current = apiBaseUrl;
      const handles = await createPcmCaptureGraph(handleFloatChunk);
      handlesRef.current = handles;
      isRecordingRef.current = true;
      setIsRecording(true);
      setMode('whisper-live');
      setActiveModel(`whisper-${status.model}`);

      startRollingWhisperLoop(apiBaseUrl);

      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
      }, 250);
    } catch (err) {
      cleanupHardware();
      setMode('idle');
      setError(err instanceof Error ? err.message : 'Could not start local voice capture.');
    }
  }, [cleanupHardware, handleFloatChunk, startRollingWhisperLoop]);

  const stopRecording = useCallback(async (): Promise<{
    audioBlob: Blob | null;
    transcript: string;
  }> => {
    cleanupHardware();
    setIsFinalizing(true);

    const chunks = pcmChunksRef.current.slice();
    const wavBlob =
      chunks.length > 0 ? encodeInt16PcmToWavBlob(chunks, WHISPER_SAMPLE_RATE) : null;
    let finalTranscript = liveTextRef.current.trim();
    const apiBaseUrl = apiBaseUrlRef.current;

    try {
      if (wavBlob && wavBlob.size > 44 && apiBaseUrl) {
        const result = await transcribeWithLocalWhisper({
          apiBaseUrl,
          audioBlob: wavBlob,
          prompt: vocabularyHintRef.current,
        });
        if (result.transcript) {
          finalTranscript = result.transcript;
          setActiveModel(result.model);
          setError(null);
        }
      }
    } catch (err) {
      if (!finalTranscript) {
        setError(err instanceof Error ? err.message : 'Final local transcription failed.');
      }
    } finally {
      liveTextRef.current = finalTranscript;
      setLiveTranscript(finalTranscript);
      setMode('idle');
      setIsFinalizing(false);
    }

    return { audioBlob: wavBlob, transcript: finalTranscript };
  }, [cleanupHardware]);

  const clearTranscript = useCallback(() => {
    liveTextRef.current = '';
    pcmChunksRef.current = [];
    setLiveTranscript('');
    setError(null);
  }, []);

  return {
    isRecording,
    isFinalizing,
    mode,
    activeModel,
    elapsedSec,
    micLevel,
    liveTranscript,
    error,
    needsSttInstall,
    startRecording,
    stopRecording,
    clearTranscript,
  };
}
