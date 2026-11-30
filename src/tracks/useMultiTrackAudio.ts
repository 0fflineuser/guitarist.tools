import { useCallback, useEffect, useRef, useState } from 'react';
import type { GuitarMixMode, StemMetadata, TrackMixState } from './types';
import { loadAndDecodeStems } from './audioWaveforms';

export interface MultiTrackAudioController {
  readonly isLoading: boolean;
  readonly loadError: string | null;
  readonly isPlaying: boolean;
  readonly currentTime: number;
  readonly duration: number;
  readonly waveforms: Readonly<Record<string, Float32Array>>;
  readonly mixState: Readonly<Record<string, TrackMixState>>;
  readonly guitarMode: GuitarMixMode;
  readonly hasSplitGuitar: boolean;
  readonly togglePlay: () => void;
  readonly seek: (timeSeconds: number) => void;
  readonly setVolume: (stemId: string, volume: number) => void;
  readonly toggleMute: (stemId: string) => void;
  readonly toggleSolo: (stemId: string) => void;
  readonly setGuitarMode: (mode: GuitarMixMode) => void;
}

interface ActiveNodes {
  readonly sources: AudioBufferSourceNode[];
  readonly gains: Record<string, GainNode>;
}

function buildInitialMixState(stems: readonly StemMetadata[]): Record<string, TrackMixState> {
  const initial: Record<string, TrackMixState> = {};
  for (const stem of stems) {
    initial[stem.id] = { volume: 1, isMuted: false, isSolo: false };
  }
  return initial;
}

function computeEffectiveGain(
  stem: StemMetadata,
  mixState: Readonly<Record<string, TrackMixState>>,
  hasAnySolo: boolean,
  hasSplitGuitar: boolean,
  guitarMode: GuitarMixMode,
): number {
  const track = mixState[stem.id];
  if (!track) return 0;

  const isExcludedByGuitarMode =
    hasSplitGuitar &&
    ((guitarMode === 'split' && stem.id === 'guitar') ||
      (guitarMode === 'combined' && stem.is_sub_stem));

  if (isExcludedByGuitarMode || track.isMuted) return 0;
  if (hasAnySolo && !track.isSolo) return 0;
  return track.volume;
}

function createPlaybackGraph(
  ctx: AudioContext,
  stems: readonly StemMetadata[],
  buffers: Readonly<Record<string, AudioBuffer>>,
  mixState: Readonly<Record<string, TrackMixState>>,
  hasSplitGuitar: boolean,
  guitarMode: GuitarMixMode,
  offsetSeconds: number,
): ActiveNodes {
  const sources: AudioBufferSourceNode[] = [];
  const gains: Record<string, GainNode> = {};
  const hasAnySolo = stems.some((s) => mixState[s.id]?.isSolo);

  for (const stem of stems) {
    const buffer = buffers[stem.id];
    if (!buffer) continue;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gainNode = ctx.createGain();
    gainNode.gain.value = computeEffectiveGain(
      stem,
      mixState,
      hasAnySolo,
      hasSplitGuitar,
      guitarMode,
    );
    source.connect(gainNode);
    gainNode.connect(ctx.destination);
    source.start(0, offsetSeconds);
    sources.push(source);
    gains[stem.id] = gainNode;
  }

  return { sources, gains };
}

/**
 * Sample-accurate Web Audio multi-track mixer for a single separated job.
 * Callers should key the parent mixer component by `job.id` so switching jobs cleanly resets state.
 */
export function useMultiTrackAudio(
  apiBaseUrl: string,
  jobId: string,
  stems: readonly StemMetadata[],
): MultiTrackAudioController {
  const hasSplitGuitar =
    stems.some((s) => s.id === 'lead_guitar') && stems.some((s) => s.id === 'guitar');

  const [isLoading, setIsLoading] = useState(stems.length > 0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [waveforms, setWaveforms] = useState<Record<string, Float32Array>>({});
  const [mixState, setMixState] = useState<Record<string, TrackMixState>>(() =>
    buildInitialMixState(stems),
  );
  const [guitarMode, setGuitarMode] = useState<GuitarMixMode>('split');

  const audioContextRef = useRef<AudioContext | null>(null);
  const buffersRef = useRef<Record<string, AudioBuffer>>({});
  const activeNodesRef = useRef<ActiveNodes | null>(null);
  const startedAtContextTimeRef = useRef(0);
  const offsetSecondsRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);

  const stopActiveSources = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    const active = activeNodesRef.current;
    if (!active) return;
    for (const source of active.sources) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Source already stopped at buffer end.
      }
    }
    activeNodesRef.current = null;
  }, []);

  useEffect(() => {
    const active = activeNodesRef.current;
    const ctx = audioContextRef.current;
    if (!active || !ctx) return;

    const hasAnySolo = stems.some((s) => mixState[s.id]?.isSolo);
    for (const stem of stems) {
      const gainNode = active.gains[stem.id];
      if (!gainNode) continue;
      const targetGain = computeEffectiveGain(
        stem,
        mixState,
        hasAnySolo,
        hasSplitGuitar,
        guitarMode,
      );
      gainNode.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.015);
    }
  }, [mixState, guitarMode, stems, hasSplitGuitar]);

  useEffect(() => {
    if (stems.length === 0) return () => stopActiveSources();

    let isCancelled = false;
    const ctx = audioContextRef.current ?? new AudioContext();
    audioContextRef.current = ctx;

    void loadAndDecodeStems(ctx, apiBaseUrl, jobId, stems)
      .then((decoded) => {
        if (isCancelled) return;
        buffersRef.current = decoded.buffers;
        setWaveforms(decoded.waveforms);
        setDuration(decoded.duration);
        setLoadError(null);
        setIsLoading(false);
      })
      .catch((error: unknown) => {
        if (isCancelled) return;
        setLoadError(error instanceof Error ? error.message : 'Failed to decode audio stems.');
        setIsLoading(false);
      });

    return () => {
      isCancelled = true;
      stopActiveSources();
      if (audioContextRef.current) {
        void audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
    };
  }, [apiBaseUrl, jobId, stems, stopActiveSources]);

  const startPlaybackFrom = useCallback(
    (startOffset: number) => {
      const ctx = audioContextRef.current;
      if (!ctx || duration <= 0) return;

      if (ctx.state === 'suspended') void ctx.resume();
      stopActiveSources();

      const clampedOffset = Math.max(0, Math.min(startOffset, duration));
      activeNodesRef.current = createPlaybackGraph(
        ctx,
        stems,
        buffersRef.current,
        mixState,
        hasSplitGuitar,
        guitarMode,
        clampedOffset,
      );
      startedAtContextTimeRef.current = ctx.currentTime;
      offsetSecondsRef.current = clampedOffset;
      setIsPlaying(true);

      const tick = () => {
        const nextPosition =
          offsetSecondsRef.current + (ctx.currentTime - startedAtContextTimeRef.current);
        if (nextPosition >= duration) {
          stopActiveSources();
          offsetSecondsRef.current = 0;
          setCurrentTime(0);
          setIsPlaying(false);
          return;
        }
        setCurrentTime(nextPosition);
        rafIdRef.current = requestAnimationFrame(tick);
      };
      rafIdRef.current = requestAnimationFrame(tick);
    },
    [duration, stems, mixState, hasSplitGuitar, guitarMode, stopActiveSources],
  );

  const togglePlay = useCallback(() => {
    const ctx = audioContextRef.current;
    if (!ctx || isLoading || duration <= 0) return;
    if (!isPlaying) {
      startPlaybackFrom(offsetSecondsRef.current);
      return;
    }
    const elapsed = ctx.currentTime - startedAtContextTimeRef.current;
    offsetSecondsRef.current = Math.min(duration, offsetSecondsRef.current + elapsed);
    stopActiveSources();
    setCurrentTime(offsetSecondsRef.current);
    setIsPlaying(false);
  }, [isLoading, duration, isPlaying, stopActiveSources, startPlaybackFrom]);

  const seek = useCallback(
    (timeSeconds: number) => {
      const clamped = Math.max(0, Math.min(timeSeconds, duration));
      offsetSecondsRef.current = clamped;
      setCurrentTime(clamped);
      if (isPlaying) startPlaybackFrom(clamped);
    },
    [duration, isPlaying, startPlaybackFrom],
  );

  const setVolume = useCallback((stemId: string, volume: number) => {
    setMixState((prev) => {
      const current = prev[stemId] ?? { volume: 1, isMuted: false, isSolo: false };
      return {
        ...prev,
        [stemId]: { ...current, volume: Math.max(0, Math.min(1.5, volume)) },
      };
    });
  }, []);

  const toggleMute = useCallback((stemId: string) => {
    setMixState((prev) => {
      const current = prev[stemId] ?? { volume: 1, isMuted: false, isSolo: false };
      return {
        ...prev,
        [stemId]: { ...current, isMuted: !current.isMuted },
      };
    });
  }, []);

  const toggleSolo = useCallback((stemId: string) => {
    setMixState((prev) => {
      const current = prev[stemId] ?? { volume: 1, isMuted: false, isSolo: false };
      return {
        ...prev,
        [stemId]: { ...current, isSolo: !current.isSolo },
      };
    });
  }, []);

  return {
    isLoading,
    loadError,
    isPlaying,
    currentTime,
    duration,
    waveforms,
    mixState,
    guitarMode,
    hasSplitGuitar,
    togglePlay,
    seek,
    setVolume,
    toggleMute,
    toggleSolo,
    setGuitarMode,
  };
}
