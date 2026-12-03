export type CallResponseDifficulty = 'beginner' | 'intermediate' | 'advanced';

export type CallResponseBars = 1 | 2;

export type CallResponsePhase = 'idle' | 'count-in' | 'call' | 'response' | 'review';

export type CallResponseHitGrade = 'perfect' | 'good' | 'early' | 'late' | 'miss';

export interface CallResponsePattern {
  readonly id: string;
  readonly name: string;
  readonly difficulty: CallResponseDifficulty;
  readonly bars: CallResponseBars;
  /** 16th-note slot indices (0..15 for 1 bar, 0..31 for 2 bars). */
  readonly slots: readonly number[];
  /** Emphasized groove accents (subset of `slots`). */
  readonly accentSlots: readonly number[];
  readonly feelHint: string;
}

export interface SlotGradeResult {
  readonly slot: number;
  readonly grade: CallResponseHitGrade;
  readonly deltaMs: number | null;
}

export interface CallResponseRoundResult {
  readonly slotResults: readonly SlotGradeResult[];
  readonly perfectCount: number;
  readonly goodCount: number;
  readonly earlyLateCount: number;
  readonly missCount: number;
  readonly extraHits: number;
  readonly accuracyPct: number;
  readonly avgOffsetMs: number | null;
  readonly passed: boolean;
}

export const CALL_RESPONSE_PASS_PCT = 75;
export const PERFECT_WINDOW_MS = 28;
export const GOOD_WINDOW_MS = 58;

export const CALL_RESPONSE_PATTERNS: readonly CallResponsePattern[] = [
  // Beginner — 1 Bar
  {
    id: 'beg-1-quarters',
    name: 'Steady Quarters',
    difficulty: 'beginner',
    bars: 1,
    slots: [0, 4, 8, 12],
    accentSlots: [0, 8],
    feelHint: 'Lock straight downstrokes onto beats 1, 2, 3, and 4.',
  },
  {
    id: 'beg-1-rock-eighths',
    name: 'Rock 8th Pocket',
    difficulty: 'beginner',
    bars: 1,
    slots: [0, 2, 4, 8, 10, 12],
    accentSlots: [0, 4, 8, 12],
    feelHint: 'Two eighth-note pushes on beats 1 and 3, steady quarters on 2 and 4.',
  },
  {
    id: 'beg-1-backbeat-push',
    name: 'Backbeat Push',
    difficulty: 'beginner',
    bars: 1,
    slots: [0, 4, 6, 8, 12],
    accentSlots: [0, 4, 12],
    feelHint: 'Notice the upbeat "and" of beat 2 leading cleanly into beat 3.',
  },
  {
    id: 'beg-1-pop-strum',
    name: 'Open Groove',
    difficulty: 'beginner',
    bars: 1,
    slots: [0, 4, 6, 10, 12, 14],
    accentSlots: [0, 4, 12],
    feelHint: 'Hold across beat 3 — let the upbeat "and" of 2 carry the groove.',
  },

  // Beginner — 2 Bars
  {
    id: 'beg-2-rock-phrase',
    name: 'Two-Bar Rock Phrase',
    difficulty: 'beginner',
    bars: 2,
    slots: [0, 4, 6, 8, 12, 16, 18, 20, 24, 28],
    accentSlots: [0, 8, 16, 24],
    feelHint: 'Bar 1 opens with a beat-2 push; Bar 2 answers with an eighth-note start.',
  },
  {
    id: 'beg-2-anthem',
    name: 'Anthem Riff',
    difficulty: 'beginner',
    bars: 2,
    slots: [0, 2, 4, 8, 12, 14, 16, 20, 24, 26, 28],
    accentSlots: [0, 12, 16, 28],
    feelHint: 'Keep your picking hand swinging steadily in eighths across the barline.',
  },

  // Intermediate — 1 Bar
  {
    id: 'int-1-gallop-hook',
    name: 'Classic Gallop Hook',
    difficulty: 'intermediate',
    bars: 1,
    slots: [0, 2, 3, 4, 6, 7, 8, 12],
    accentSlots: [0, 4, 8, 12],
    feelHint: 'Two tight metal gallops (1 & a, 2 & a) followed by heavy quarter hits.',
  },
  {
    id: 'int-1-reverse-gallop',
    name: 'Reverse Gallop Riff',
    difficulty: 'intermediate',
    bars: 1,
    slots: [0, 1, 2, 4, 8, 9, 10, 12],
    accentSlots: [0, 4, 8, 12],
    feelHint: 'Two quick 16ths right on beats 1 and 3 landing cleanly on the "and".',
  },
  {
    id: 'int-1-syncopated-rock',
    name: 'Syncopated Riff',
    difficulty: 'intermediate',
    bars: 1,
    slots: [0, 3, 6, 8, 10, 14],
    accentSlots: [0, 3, 6, 8],
    feelHint: 'Anticipate beat 2 on the "a" of 1, then hit the "and" of 2 and 4.',
  },
  {
    id: 'int-1-palm-mute-bounce',
    name: 'Palm-Mute Bounce',
    difficulty: 'intermediate',
    bars: 1,
    slots: [0, 2, 4, 7, 8, 10, 12, 14],
    accentSlots: [0, 4, 8, 12],
    feelHint: 'Watch the quick pickup on the "a" of beat 2 right into beat 3.',
  },

  // Intermediate — 2 Bars
  {
    id: 'int-2-gallop-turnaround',
    name: 'Gallop Turnaround',
    difficulty: 'intermediate',
    bars: 2,
    slots: [0, 2, 3, 4, 8, 10, 11, 12, 16, 18, 19, 20, 22, 24, 28, 30],
    accentSlots: [0, 8, 16, 24],
    feelHint: 'Gallop on beats 1 & 3 in bar 1, then drive the turnaround in bar 2.',
  },
  {
    id: 'int-2-syncopated-call',
    name: 'Syncopated Two-Bar',
    difficulty: 'intermediate',
    bars: 2,
    slots: [0, 3, 6, 8, 12, 14, 16, 18, 22, 24, 27, 30],
    accentSlots: [0, 6, 16, 24],
    feelHint: 'Feel the dotted-eighth spacing across both bars without rushing.',
  },

  // Advanced — 1 Bar
  {
    id: 'adv-1-funk-pocket',
    name: '16th Funk Pocket',
    difficulty: 'advanced',
    bars: 1,
    slots: [0, 3, 4, 7, 10, 12, 15],
    accentSlots: [0, 4, 10, 12],
    feelHint: 'Keep a constant 16th-note pendulum; accent the "a" of 1, 2, and 4.',
  },
  {
    id: 'adv-1-djent-332',
    name: 'Djent 3+3+2 Syncopation',
    difficulty: 'advanced',
    bars: 1,
    slots: [0, 3, 6, 8, 11, 14],
    accentSlots: [0, 3, 6, 8, 11, 14],
    feelHint: 'Group 16ths in 3+3+2 twice across the bar for modern polyrhythmic punch.',
  },
  {
    id: 'adv-1-thrash-burst',
    name: 'Thrash Gallop Burst',
    difficulty: 'advanced',
    bars: 1,
    slots: [0, 2, 3, 4, 5, 6, 8, 10, 11, 12, 14, 15],
    accentSlots: [0, 4, 8, 12],
    feelHint: 'Alternate seamlessly between gallop, 16th burst, and upbeat chugs.',
  },
  {
    id: 'adv-1-displaced-16ths',
    name: 'Displaced 16ths',
    difficulty: 'advanced',
    bars: 1,
    slots: [0, 1, 3, 6, 9, 11, 12, 14],
    accentSlots: [0, 6, 12],
    feelHint: 'Stay calm on beat 3 — the hit lands one 16th late on "e" of 3.',
  },

  // Advanced — 2 Bars
  {
    id: 'adv-2-prog-groove',
    name: 'Progressive 16th Phrase',
    difficulty: 'advanced',
    bars: 2,
    slots: [0, 3, 6, 9, 12, 14, 16, 19, 20, 22, 25, 28, 30, 31],
    accentSlots: [0, 6, 12, 16, 22, 28],
    feelHint: 'Three-16th grouping crosses bar 1 into a tight double-16th bar-2 tag.',
  },
  {
    id: 'adv-2-metalcore-breakdown',
    name: 'Syncopated Breakdown',
    difficulty: 'advanced',
    bars: 2,
    slots: [0, 2, 3, 6, 8, 11, 12, 15, 16, 18, 19, 22, 24, 26, 27, 28],
    accentSlots: [0, 6, 12, 16, 24, 28],
    feelHint: 'Choke the rests tightly between the gallop clusters and off-beat chugs.',
  },
];

export function listCallResponsePatterns(
  difficulty: CallResponseDifficulty,
  bars: CallResponseBars,
): CallResponsePattern[] {
  return CALL_RESPONSE_PATTERNS.filter((p) => p.difficulty === difficulty && p.bars === bars);
}

export function pickNextCallResponsePattern(
  difficulty: CallResponseDifficulty,
  bars: CallResponseBars,
  previousId?: string,
  random: () => number = Math.random,
): CallResponsePattern {
  const pool = listCallResponsePatterns(difficulty, bars);
  const candidates =
    pool.length > 1 && previousId ? pool.filter((p) => p.id !== previousId) : pool;
  if (candidates.length === 0) {
    return CALL_RESPONSE_PATTERNS[0]!;
  }
  const idx = Math.floor(random() * candidates.length) % candidates.length;
  return candidates[idx]!;
}

/**
 * Formats a 16th-note slot index into its standard rhythmic syllable (`1`, `e`, `&`, `a`).
 */
export function formatSixteenthSyllable(slotInBar: number): string {
  const sub = ((slotInBar % 4) + 4) % 4;
  if (sub === 0) return String(Math.floor((slotInBar % 16) / 4) + 1);
  if (sub === 1) return 'e';
  if (sub === 2) return '&';
  return 'a';
}

/**
 * Grades a guitarist's detected pick onset timestamps against a Call-and-Response pattern
 * starting at `responseStartPerfMs` at `bpm`.
 */
export function gradeCallResponseAttempt(opts: {
  pattern: CallResponsePattern;
  responseStartPerfMs: number;
  bpm: number;
  detectedOnsetsMs: readonly number[];
}): CallResponseRoundResult {
  const { pattern, responseStartPerfMs, bpm, detectedOnsetsMs } = opts;
  const safeBpm = Math.max(40, Math.min(260, bpm));
  const sixteenthMs = (60_000 / safeBpm) / 4;
  const maxWindowMs = Math.min(125, Math.max(68, sixteenthMs * 0.85));

  const sortedOnsets = [...detectedOnsetsMs].sort((a, b) => a - b);
  const consumedOnsetIdx = new Set<number>();

  const slotResults: SlotGradeResult[] = [];
  let perfectCount = 0;
  let goodCount = 0;
  let earlyLateCount = 0;
  let missCount = 0;
  const matchedDeltas: number[] = [];

  for (const slot of pattern.slots) {
    const expectedMs = responseStartPerfMs + slot * sixteenthMs;
    let bestIdx = -1;
    let bestAbs = Infinity;
    let bestDelta = 0;

    for (let i = 0; i < sortedOnsets.length; i++) {
      if (consumedOnsetIdx.has(i)) continue;
      const delta = sortedOnsets[i]! - expectedMs;
      const absDelta = Math.abs(delta);
      if (absDelta <= maxWindowMs && absDelta < bestAbs) {
        bestAbs = absDelta;
        bestDelta = delta;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      consumedOnsetIdx.add(bestIdx);
      const roundedDelta = Math.round(bestDelta);
      matchedDeltas.push(roundedDelta);

      let grade: CallResponseHitGrade;
      if (bestAbs <= PERFECT_WINDOW_MS) {
        grade = 'perfect';
        perfectCount += 1;
      } else if (bestAbs <= GOOD_WINDOW_MS) {
        grade = 'good';
        goodCount += 1;
      } else {
        grade = bestDelta < 0 ? 'early' : 'late';
        earlyLateCount += 1;
      }
      slotResults.push({ slot, grade, deltaMs: roundedDelta });
    } else {
      missCount += 1;
      slotResults.push({ slot, grade: 'miss', deltaMs: null });
    }
  }

  // Count unmatched onsets that occurred inside the response bar window as extra/stray hits
  const totalSlots = pattern.bars * 16;
  const responseEndMs = responseStartPerfMs + totalSlots * sixteenthMs + maxWindowMs;
  const responseMinMs = responseStartPerfMs - maxWindowMs;
  let extraHits = 0;
  for (let i = 0; i < sortedOnsets.length; i++) {
    if (consumedOnsetIdx.has(i)) continue;
    const t = sortedOnsets[i]!;
    if (t >= responseMinMs && t <= responseEndMs) {
      extraHits += 1;
    }
  }

  const weightedScore = perfectCount * 1.0 + goodCount * 0.85 + earlyLateCount * 0.45;
  const denominator = Math.max(1, pattern.slots.length + extraHits * 0.5);
  const accuracyPct = Math.max(0, Math.min(100, Math.round((weightedScore / denominator) * 100)));

  const avgOffsetMs =
    matchedDeltas.length > 0
      ? Math.round((matchedDeltas.reduce((sum, d) => sum + d, 0) / matchedDeltas.length) * 10) / 10
      : null;

  return {
    slotResults,
    perfectCount,
    goodCount,
    earlyLateCount,
    missCount,
    extraHits,
    accuracyPct,
    avgOffsetMs,
    passed: accuracyPct >= CALL_RESPONSE_PASS_PCT,
  };
}
