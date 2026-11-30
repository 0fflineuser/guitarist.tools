import { useCallback, useEffect, useRef, useState } from 'react';
import type { EffectiveBeat } from './beatMapMath';
import { TrackBeatScheduler } from './trackBeatScheduler';
import {
  mapElapsedToSongPosition,
  resolveTrackPlayStart,
  type TrackLoopRange,
} from './trackLoopMath';
import type {
  GuitarMixMode,
  SmartMetronomeSettings,
  StemMetadata,
  TrackMixState,
} from './types';
import { loadAndDecodeStems } from './audioWaveforms';

const ATOMIC_START_LEAD_SEC = 0.03;

export interface MultiTrackAudioController {
  readonly isLoading: boolean;
  readonly loadError: string | null;
  readonly isPlaying: boolean;
  readonly currentTime: number;
  readonly duration: number;
  readonly loopPass: number;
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
  startAtAudioTime: number,
  activeLoopRange: TrackLoopRange | null,
): ActiveNodes {
  const sources: AudioBufferSourceNode[] = [];
  const gains: Record<string, GainNode> = {};
  const hasAnySolo = stems.some((s) => mixState[s.id]?.isSolo);

  for (const stem of stems) {
    const buffer = buffers[stem.id];
    if (!buffer) continue;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    if (activeLoopRange && activeLoopRange.endTime > activeLoopRange.startTime) {
      source.loop = true;
      source.loopStart = Math.max(0, Math.min(activeLoopRange.startTime, buffer.duration));
      source.loopEnd = Math.max(
        source.loopStart + 0.05,
        Math.min(activeLoopRange.endTime, buffer.duration),
      );
    }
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
    source.start(startAtAudioTime, offsetSeconds);
    sources.push(source);
    gains[stem.id] = gainNode;
  }

  return { sources, gains };
}

function serializeLoopKey(loop: TrackLoopRange | null): string {
  return loop ? `${loop.startTime.toFixed(4)}:${loop.endTime.toFixed(4)}` : 'none';
}

/**
 * Sample-accurate Web Audio multi-track mixer for a single separated job.
 * Callers should key the parent mixer component by `job.id` so switching jobs cleanly resets state.
 */
export function useMultiTrackAudio(
  apiBaseUrl: string,
  jobId: string,
  stems: readonly StemMetadata[],
  effectiveBeats: readonly EffectiveBeat[],
  metronomeSettings: SmartMetronomeSettings,
  activeLoopRange: TrackLoopRange | null = null,
): MultiTrackAudioController {
  const hasSplitGuitar =
    stems.some((s) => s.id === 'lead_guitar') && stems.some((s) => s.id === 'guitar');

  const [isLoading, setIsLoading] = useState(stems.length > 0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loopPass, setLoopPass] = useState(1);
  const [waveforms, setWaveforms] = useState<Record<string, Float32Array>>({});
  const [mixState, setMixState] = useState<Record<string, TrackMixState>>(() =>
    buildInitialMixState(stems),
  );
  const [guitarMode, setGuitarMode] = useState<GuitarMixMode>('split');

  const audioContextRef = useRef<AudioContext | null>(null);
  const buffersRef = useRef<Record<string, AudioBuffer>>({});
  const activeNodesRef = useRef<ActiveNodes | null>(null);
  const beatSchedulerRef = useRef<TrackBeatScheduler | null>(null);
  const startedAtContextTimeRef = useRef(0);
  const offsetSecondsRef = useRef(0);
  const activeLoopRef = useRef<TrackLoopRange | null>(activeLoopRange);
  const appliedLoopKeyRef = useRef<string>(serializeLoopKey(activeLoopRange));
  const isPlayingRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);

  if (beatSchedulerRef.current === null) {
    beatSchedulerRef.current = new TrackBeatScheduler(metronomeSettings);
  }

  useEffect(() => {
    beatSchedulerRef.current?.setEffectiveBeats(effectiveBeats);
  }, [effectiveBeats]);

  useEffect(() => {
    beatSchedulerRef.current?.updateSettings(metronomeSettings);
  }, [metronomeSettings]);

  const stopActiveSources = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    beatSchedulerRef.current?.stop();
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
    (startOffset: number, loopOverride?: TrackLoopRange | null) => {
      const ctx = audioContextRef.current;
      if (!ctx || duration <= 0) return;

      if (ctx.state === 'suspended') void ctx.resume();
      stopActiveSources();

      const resolvedLoop = loopOverride === undefined ? activeLoopRef.current : loopOverride;
      const clampedOffset = Math.max(0, Math.min(startOffset, duration));
      const startAt = ctx.currentTime + ATOMIC_START_LEAD_SEC;
      activeNodesRef.current = createPlaybackGraph(
        ctx,
        stems,
        buffersRef.current,
        mixState,
        hasSplitGuitar,
        guitarMode,
        clampedOffset,
        startAt,
        resolvedLoop,
      );
      beatSchedulerRef.current?.start(ctx, startAt, clampedOffset, resolvedLoop);
      startedAtContextTimeRef.current = startAt;
      offsetSecondsRef.current = clampedOffset;
      isPlayingRef.current = true;
      setLoopPass(1);
      setIsPlaying(true);

      const tick = () => {
        const elapsed = Math.max(0, ctx.currentTime - startedAtContextTimeRef.current);
        const { songTime, passNumber } = mapElapsedToSongPosition(
          offsetSecondsRef.current,
          elapsed,
          resolvedLoop,
        );
        if (!resolvedLoop && songTime >= duration) {
          stopActiveSources();
          offsetSecondsRef.current = 0;
          isPlayingRef.current = false;
          setCurrentTime(0);
          setLoopPass(1);
          setIsPlaying(false);
          return;
        }
        setCurrentTime(songTime);
        setLoopPass(passNumber);
        rafIdRef.current = requestAnimationFrame(tick);
      };
      rafIdRef.current = requestAnimationFrame(tick);
    },
    [duration, stems, mixState, hasSplitGuitar, guitarMode, stopActiveSources],
  );

  useEffect(() => {
    const nextKey = serializeLoopKey(activeLoopRange);
    const previousLoop = activeLoopRef.current;
    activeLoopRef.current = activeLoopRange;
    if (nextKey === appliedLoopKeyRef.current) return;
    appliedLoopKeyRef.current = nextKey;

    if (!isPlayingRef.current) return;
    const ctx = audioContextRef.current;
    if (!ctx) return;

    const elapsed = Math.max(0, ctx.currentTime - startedAtContextTimeRef.current);
    const { songTime } = mapElapsedToSongPosition(offsetSecondsRef.current, elapsed, previousLoop);
    const nextPos = resolveTrackPlayStart(songTime, activeLoopRange !== null, activeLoopRange);
    startPlaybackFrom(nextPos, activeLoopRange);
  }, [activeLoopRange, startPlaybackFrom]);

  const togglePlay = useCallback(() => {
    const ctx = audioContextRef.current;
    if (!ctx || isLoading || duration <= 0) return;
    if (!isPlaying) {
      const startPos = resolveTrackPlayStart(
        offsetSecondsRef.current,
        activeLoopRef.current !== null,
        activeLoopRef.current,
      );
      startPlaybackFrom(startPos);
      return;
    }
    const elapsed = Math.max(0, ctx.currentTime - startedAtContextTimeRef.current);
    const { songTime } = mapElapsedToSongPosition(
      offsetSecondsRef.current,
      elapsed,
      activeLoopRef.current,
    );
    offsetSecondsRef.current = Math.min(duration, songTime);
    stopActiveSources();
    isPlayingRef.current = false;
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
    loopPass,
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
