import { useCallback, useEffect, useRef, useState } from 'react';
import { Metronome } from '../utils/metronomeLogic';
import { getSharedAudioContext } from '../utils/audioContext';
import { GOOD_WINDOW, PERFECT_WINDOW, suggestLatency, useLatency } from '../utils/latency';
import { useAttackEvents } from './hooks';

const CALIBRATION_SAMPLES = 8;
const FEEDBACK_MS = 500;

/**
 * Shared engine for the timing trainers (Rhythm, Blues).
 *
 * Owns a private metronome, the queue of target strokes, attack grading,
 * streaks and latency calibration. The caller supplies `onStep(tick, time, api)`
 * which runs at schedule time for every grid tick; it may call
 * `api.addTarget(target)` to expect a stroke at `time` and `api.atTime(time, fn)`
 * to update the UI when that moment is actually heard.
 */
export function useTimingTrainer({ onStep, onGrade, metronomeOptions }) {
  const [metronome] = useState(() => new Metronome(metronomeOptions));
  const [latency, setLatency] = useLatency();
  const [isPlaying, setIsPlaying] = useState(false);
  const [streak, setStreak] = useState(0);
  const [maxStreak, setMaxStreak] = useState(0);
  const [hits, setHits] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [feedback, setFeedback] = useState({ text: '', key: 0 });
  const [calibrationReady, setCalibrationReady] = useState(false);

  const targetsRef = useRef([]);
  const streakRef = useRef(0);
  const startTimeRef = useRef(0);
  const sessionRef = useRef(0);
  const samplesRef = useRef([]);
  const feedbackTimerRef = useRef(null);
  const latencyRef = useRef(latency);
  const onStepRef = useRef(onStep);
  const onGradeRef = useRef(onGrade);
  useEffect(() => {
    latencyRef.current = latency;
    onStepRef.current = onStep;
    onGradeRef.current = onGrade;
  });

  const showFeedback = useCallback((text) => {
    setFeedback((f) => ({ text, key: f.key + 1 }));
    clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setFeedback((f) => ({ ...f, text: '' })), FEEDBACK_MS);
  }, []);

  const registerResult = useCallback(
    (grade, target, offsets) => {
      setAttempts((a) => a + 1);
      const isHit = grade === 'PERFECT' || grade === 'GOOD';
      if (isHit) setHits((h) => h + 1);
      const nextStreak = isHit ? streakRef.current + 1 : 0;
      streakRef.current = nextStreak;
      setStreak(nextStreak);
      setMaxStreak((m) => Math.max(m, nextStreak));
      showFeedback(grade === 'MISS_SILENT' ? 'MISS' : grade);
      onGradeRef.current?.(grade, target, offsets);
    },
    [showFeedback]
  );

  // Wire the metronome step callback once; it reads the latest handler from a ref.
  useEffect(() => {
    const session = sessionRef;
    const api = {
      addTarget: (target) => targetsRef.current.push({ ...target, hit: false }),
      atTime: (time, fn) => {
        const session = sessionRef.current;
        const delay = Math.max(0, (time - getSharedAudioContext().currentTime) * 1000);
        setTimeout(() => {
          if (session === sessionRef.current) fn();
        }, delay);
      },
    };
    metronome.setStepHandler((tick, time) => onStepRef.current?.(tick, time, api));
    return () => {
      session.current++;
      metronome.setStepHandler(null);
      metronome.stop();
    };
  }, [metronome]);

  const reset = useCallback(() => {
    targetsRef.current = [];
    streakRef.current = 0;
    setStreak(0);
    setFeedback((f) => ({ ...f, text: '' }));
  }, []);

  const start = () => {
    sessionRef.current++;
    reset();
    startTimeRef.current = metronome.start();
    setIsPlaying(true);
  };

  const stop = () => {
    sessionRef.current++;
    metronome.stop();
    reset();
    setIsPlaying(false);
  };

  const resetStats = () => {
    streakRef.current = 0;
    setStreak(0);
    setMaxStreak(0);
    setHits(0);
    setAttempts(0);
  };

  // Grade attacks against the nearest open target.
  useAttackEvents((attackTime) => {
    const adjusted = attackTime - latencyRef.current / 1000;
    if (adjusted < startTimeRef.current - GOOD_WINDOW) return;

    const targets = targetsRef.current;
    let closestIdx = -1;
    let minDiff = Infinity;
    targets.forEach((target, i) => {
      if (target.hit) return;
      const diff = Math.abs(target.time - adjusted);
      if (diff < minDiff) {
        minDiff = diff;
        closestIdx = i;
      }
    });
    const closest = targets[closestIdx];

    if (!closest || minDiff > GOOD_WINDOW) {
      registerResult('MISS', closest ?? null, null);
      return;
    }

    targets[closestIdx] = { ...closest, hit: true };
    const offsets = {
      rawMs: Math.round((attackTime - closest.time) * 1000),
      compensatedMs: Math.round((adjusted - closest.time) * 1000),
    };
    samplesRef.current = [...samplesRef.current, offsets.rawMs].slice(-CALIBRATION_SAMPLES);
    setCalibrationReady(samplesRef.current.length >= CALIBRATION_SAMPLES / 2);
    registerResult(minDiff <= PERFECT_WINDOW ? 'PERFECT' : 'GOOD', closest, offsets);
  }, isPlaying);

  // Expire targets that passed without a stroke.
  useEffect(() => {
    if (!isPlaying) return undefined;
    const interval = setInterval(() => {
      const cutoff = getSharedAudioContext().currentTime - latencyRef.current / 1000 - GOOD_WINDOW - 0.01;
      const targets = targetsRef.current;
      while (targets.length > 0 && targets[0].time < cutoff) {
        const missed = targets.shift();
        if (!missed.hit) registerResult('MISS_SILENT', missed, null);
      }
    }, 50);
    return () => clearInterval(interval);
  }, [isPlaying, registerResult]);

  useEffect(() => () => clearTimeout(feedbackTimerRef.current), []);

  const calibrate = () => {
    const suggestion = suggestLatency(samplesRef.current);
    if (suggestion === null) return null;
    setLatency(suggestion);
    samplesRef.current = [];
    setCalibrationReady(false);
    return suggestion;
  };

  return {
    metronome,
    isPlaying,
    start,
    stop,
    resetTargets: () => (targetsRef.current = []),
    streak,
    maxStreak,
    accuracy: attempts ? Math.round((hits / attempts) * 100) : null,
    resetStats,
    feedback,
    latency,
    setLatency,
    calibrate,
    calibrationReady,
  };
}
