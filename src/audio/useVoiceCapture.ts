import { useCallback, useEffect, useRef, useState } from 'react';
import { GeminiLiveTranscriber } from './geminiLiveTranscriber';
import { transcribeVoiceWithGemini } from './geminiRoutinePlanner';
import {
  computePcmPeak,
  downsampleFloat32ToInt16Pcm,
  encodeInt16PcmToWavBlob,
  GEMINI_PCM_SAMPLE_RATE,
} from './pcmAudioEncoder';

export type VoiceSttMode = 'idle' | 'connecting' | 'live-ws' | 'rolling-wav';

const ROLLING_POLL_MS = 2200;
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

export interface VoiceCaptureState {
  readonly isRecording: boolean;
  readonly isFinalizing: boolean;
  readonly mode: VoiceSttMode;
  readonly activeModel: string | null;
  readonly elapsedSec: number;
  readonly micLevel: number;
  readonly liveTranscript: string;
  readonly interimTranscript: string;
  readonly error: string | null;
  readonly startRecording: () => Promise<void>;
  readonly stopRecording: () => Promise<{ audioBlob: Blob | null; transcript: string }>;
  readonly clearTranscript: () => void;
}

/**
 * Real-time streaming voice capture hook powered by 16 kHz Web Audio PCM:
 * 1. Primary: Streams live 16 kHz PCM over Gemini's `BidiGenerateContent` WebSocket
 *    (`gemini-3.8-live`) for real-time word-by-word `inputTranscription` as you talk.
 * 2. Automatic fallback: If the Live WebSocket handshake is unavailable, streams rolling
 *    16 kHz PCM WAV snapshots to `gemini-3.8-flash` every ~2.2s so active text still appears live.
 */
export function useVoiceCapture(apiKey: string): VoiceCaptureState {
  const [isRecording, setIsRecording] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [mode, setMode] = useState<VoiceSttMode>('idle');
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const scriptNodeRef = useRef<ScriptProcessorNode | null>(null);
  const workletUrlRef = useRef<string | null>(null);
  const liveTranscriberRef = useRef<GeminiLiveTranscriber | null>(null);
  const pcmChunksRef = useRef<Int16Array[]>([]);
  const timerRef = useRef<number | null>(null);
  const rollingTimerRef = useRef<number | null>(null);
  const rollingInFlightRef = useRef(false);
  const lastTranscribedCountRef = useRef(0);
  const sawSpeechSinceLastPollRef = useRef(false);
  const liveTextRef = useRef('');
  const interimTextRef = useRef('');
  const modeRef = useRef<VoiceSttMode>('idle');
  const isRecordingRef = useRef(false);
  const apiKeyRef = useRef(apiKey.trim());

  useEffect(() => {
    apiKeyRef.current = apiKey.trim();
  }, [apiKey]);

  const stopRollingLoop = useCallback(() => {
    if (rollingTimerRef.current !== null) {
      window.clearInterval(rollingTimerRef.current);
      rollingTimerRef.current = null;
    }
    rollingInFlightRef.current = false;
  }, []);

  const cleanupAudioHardware = useCallback(() => {
    isRecordingRef.current = false;
    stopRollingLoop();
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (workletNodeRef.current) {
      workletNodeRef.current.port.onmessage = null;
      workletNodeRef.current.disconnect();
      workletNodeRef.current = null;
    }
    if (scriptNodeRef.current) {
      scriptNodeRef.current.onaudioprocess = null;
      scriptNodeRef.current.disconnect();
      scriptNodeRef.current = null;
    }
    if (workletUrlRef.current) {
      URL.revokeObjectURL(workletUrlRef.current);
      workletUrlRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setMicLevel(0);
    setIsRecording(false);
  }, [stopRollingLoop]);

  const disposeAll = useCallback(() => {
    liveTranscriberRef.current?.dispose();
    liveTranscriberRef.current = null;
    cleanupAudioHardware();
    modeRef.current = 'idle';
    setMode('idle');
  }, [cleanupAudioHardware]);

  useEffect(() => disposeAll, [disposeAll]);

  const startRollingWavTranscription = useCallback(() => {
    if (!isRecordingRef.current || rollingTimerRef.current !== null) return;
    modeRef.current = 'rolling-wav';
    setMode('rolling-wav');
    setActiveModel('gemini-3.8-flash');

    const runSnapshot = async () => {
      if (!isRecordingRef.current || rollingInFlightRef.current) return;
      const key = apiKeyRef.current;
      if (!key) return;
      const currentCount = pcmChunksRef.current.length;
      if (currentCount === 0 || currentCount === lastTranscribedCountRef.current) return;
      if (!sawSpeechSinceLastPollRef.current) return;

      rollingInFlightRef.current = true;
      sawSpeechSinceLastPollRef.current = false;
      const snapshotChunks = pcmChunksRef.current.slice();
      lastTranscribedCountRef.current = snapshotChunks.length;

      try {
        const wavBlob = encodeInt16PcmToWavBlob(snapshotChunks, GEMINI_PCM_SAMPLE_RATE);
        const result = await transcribeVoiceWithGemini({ apiKey: key, audioBlob: wavBlob });
        if (isRecordingRef.current && result.transcript) {
          liveTextRef.current = result.transcript;
          interimTextRef.current = '';
          setLiveTranscript(result.transcript);
          setInterimTranscript('');
          setActiveModel(result.model);
          setError(null);
        }
      } catch (err) {
        if (isRecordingRef.current) {
          setError(err instanceof Error ? err.message : 'Live transcription error.');
        }
      } finally {
        rollingInFlightRef.current = false;
      }
    };

    rollingTimerRef.current = window.setInterval(() => {
      void runSnapshot();
    }, ROLLING_POLL_MS);
  }, []);

  const handleFloatChunk = useCallback((samples: Float32Array, sampleRate: number) => {
    if (!isRecordingRef.current) return;
    const peak = computePcmPeak(samples);
    setMicLevel(Math.min(1, peak * 3.0));
    if (peak >= MIN_VOICE_PEAK_THRESHOLD) {
      sawSpeechSinceLastPollRef.current = true;
    }

    const pcm16 = downsampleFloat32ToInt16Pcm(samples, sampleRate, GEMINI_PCM_SAMPLE_RATE);
    if (pcm16.length === 0) return;
    pcmChunksRef.current.push(pcm16);
    liveTranscriberRef.current?.pushPcm16(pcm16);
  }, []);

  const startRecording = useCallback(async () => {
    setError(null);
    liveTextRef.current = '';
    interimTextRef.current = '';
    setLiveTranscript('');
    setInterimTranscript('');
    setElapsedSec(0);
    setActiveModel(null);
    pcmChunksRef.current = [];
    lastTranscribedCountRef.current = 0;
    sawSpeechSinceLastPollRef.current = false;

    const cleanKey = apiKeyRef.current;
    if (!cleanKey) {
      setError('Add your Gemini API key in Settings first.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone capture is unavailable here. Type your routine below instead.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      streamRef.current = stream;

      const ctx = new AudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      audioCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      silentGain.connect(ctx.destination);

      isRecordingRef.current = true;
      setIsRecording(true);
      modeRef.current = 'connecting';
      setMode('connecting');

      let workletAttached = false;
      if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          const blobUrl = URL.createObjectURL(
            new Blob([PCM_WORKLET_SOURCE], { type: 'application/javascript' }),
          );
          workletUrlRef.current = blobUrl;
          await ctx.audioWorklet.addModule(blobUrl);
          const worklet = new AudioWorkletNode(ctx, 'gt-pcm-capture');
          worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
            if (event.data instanceof Float32Array) {
              handleFloatChunk(event.data, ctx.sampleRate);
            }
          };
          source.connect(worklet);
          worklet.connect(silentGain);
          workletNodeRef.current = worklet;
          workletAttached = true;
        } catch {
          // Fall back to ScriptProcessorNode below
        }
      }

      if (!workletAttached) {
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) => {
          const input = event.inputBuffer.getChannelData(0);
          handleFloatChunk(new Float32Array(input), ctx.sampleRate);
        };
        source.connect(processor);
        processor.connect(silentGain);
        scriptNodeRef.current = processor;
      }

      const transcriber = new GeminiLiveTranscriber(cleanKey, {
        onReady: (model) => {
          if (!isRecordingRef.current) return;
          modeRef.current = 'live-ws';
          setMode('live-ws');
          setActiveModel(model);
          setError(null);
        },
        onTranscript: (committed, interim) => {
          if (!isRecordingRef.current) return;
          liveTextRef.current = committed;
          interimTextRef.current = interim;
          setLiveTranscript(committed);
          setInterimTranscript(interim);
        },
        onFallback: () => {
          if (!isRecordingRef.current) return;
          liveTranscriberRef.current = null;
          startRollingWavTranscription();
        },
      });
      liveTranscriberRef.current = transcriber;
      transcriber.connect();

      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
      }, 250);
    } catch (err) {
      disposeAll();
      const detail = err instanceof Error ? err.message : 'Microphone permission denied.';
      setError(`Could not access microphone: ${detail}`);
    }
  }, [disposeAll, handleFloatChunk, startRollingWavTranscription]);

  const stopRecording = useCallback(async (): Promise<{
    audioBlob: Blob | null;
    transcript: string;
  }> => {
    const activeMode = modeRef.current;
    const transcriber = liveTranscriberRef.current;
    liveTranscriberRef.current = null;

    cleanupAudioHardware();
    setIsFinalizing(true);

    const chunks = pcmChunksRef.current.slice();
    const wavBlob =
      chunks.length > 0 ? encodeInt16PcmToWavBlob(chunks, GEMINI_PCM_SAMPLE_RATE) : null;

    let finalTranscript = [liveTextRef.current.trim(), interimTextRef.current.trim()]
      .filter(Boolean)
      .join(' ')
      .trim();

    try {
      if (transcriber && activeMode === 'live-ws') {
        const flushed = await transcriber.finish();
        if (flushed) finalTranscript = flushed;
      } else {
        transcriber?.dispose();
      }

      // If we ran in rolling-WAV fallback (or live WS produced nothing), do one clean final WAV pass
      const needsFinalWavPass =
        wavBlob &&
        wavBlob.size > 44 &&
        apiKeyRef.current &&
        (activeMode === 'rolling-wav' || activeMode === 'connecting' || !finalTranscript);

      if (needsFinalWavPass) {
        const res = await transcribeVoiceWithGemini({
          apiKey: apiKeyRef.current,
          audioBlob: wavBlob,
        });
        if (res.transcript) {
          finalTranscript = res.transcript;
          setActiveModel(res.model);
          setError(null);
        }
      }
    } catch (err) {
      if (!finalTranscript) {
        setError(err instanceof Error ? err.message : 'Final transcription failed.');
      }
    } finally {
      liveTextRef.current = finalTranscript;
      interimTextRef.current = '';
      setLiveTranscript(finalTranscript);
      setInterimTranscript('');
      modeRef.current = 'idle';
      setMode('idle');
      setIsFinalizing(false);
    }

    return { audioBlob: wavBlob, transcript: finalTranscript };
  }, [cleanupAudioHardware]);

  const clearTranscript = useCallback(() => {
    liveTextRef.current = '';
    interimTextRef.current = '';
    pcmChunksRef.current = [];
    setLiveTranscript('');
    setInterimTranscript('');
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
    interimTranscript,
    error,
    startRecording,
    stopRecording,
    clearTranscript,
  };
}
