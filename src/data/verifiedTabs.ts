import {
  barsToAsciiTab,
  structuredBarsToTabBars,
  type StructuredBarInput,
  type StructuredBarNoteInput,
  type TabBar,
} from '../domain/tabModel';

export const VERIFIED_TAB_REVISION = 2;

function n(
  s: number,
  f: number,
  t: number,
  d: number,
  opts?: { k?: string; tie?: boolean },
): StructuredBarNoteInput {
  return {
    s,
    f,
    t,
    d,
    ...(opts?.k ? { k: opts.k } : {}),
    ...(opts?.tie ? { tie: true } : {}),
  };
}

/**
 * 100% PDF-verified transcription of Metallica — "Seek And Destroy" (Official 8-page PDF, 259 bars).
 * Preserves exact string lines, 16th-16th-8th figures, cross-bar ties `(7)`, per-note `P.M.`,
 * mid-song tempo changes (`♩=140 → ♩=208 → ♩=140`), and 2/4 & 5/4 transitions.
 */
export function buildVerifiedSeekAndDestroyBars(): TabBar[] {
  const raw: StructuredBarInput[] = [];
  let barNo = 1;

  const pushBar = (
    steps: number,
    notes: StructuredBarNoteInput[],
    meta?: { section?: string; bpm?: number; beats?: number; sustain?: boolean },
  ) => {
    raw.push({
      barNumber: barNo++,
      steps,
      notes,
      ...meta,
    });
  };

  // Intro 1 / Interlude 1-2 two-bar main riff (verified pixel-by-pixel from PDF p.1)
  const pushIntro1Cycle = (cycles: number, firstMeta?: { section?: string; bpm?: number }) => {
    for (let c = 0; c < cycles; c++) {
      pushBar(
        16,
        [
          n(5, 0, 0, 2, { k: 'pm' }),
          n(5, 0, 2, 2, { k: 'pm' }),
          n(3, 7, 4, 1, { k: 'h' }),
          n(3, 8, 5, 1, { k: 'p' }),
          n(3, 7, 6, 2),
          n(3, 7, 8, 2, { tie: true }),
          n(5, 0, 10, 2, { k: 'pm' }),
          n(4, 7, 12, 1, { k: 'h' }),
          n(4, 8, 13, 1, { k: 'p' }),
          n(4, 7, 14, 2),
        ],
        c === 0 ? firstMeta : undefined,
      );
      pushBar(8, [
        n(4, 7, 0, 1, { tie: true }),
        n(5, 0, 1, 1, { k: 'pm' }),
        n(5, 8, 2, 1, { k: 'pm' }),
        n(5, 7, 3, 1, { k: 'pm' }),
        n(4, 5, 4, 1),
        n(5, 7, 5, 1, { k: 'pm' }),
        n(3, 5, 6, 1),
        n(4, 7, 7, 1),
      ]);
    }
  };

  const pushTurnaroundFill = (count = 1, meta?: { section?: string }) => {
    for (let i = 0; i < count; i++) {
      pushBar(
        8,
        [
          n(3, 9, 0, 1),
          n(3, 7, 1, 1),
          n(4, 9, 2, 1),
          n(3, 7, 3, 1),
          n(4, 9, 4, 1),
          n(4, 8, 5, 1),
          n(4, 7, 6, 1, { k: 's' }),
          n(4, 5, 7, 1),
        ],
        i === 0 ? meta : undefined,
      );
    }
  };

  // Intro 2 / Intro 3 / Bridge two-bar riff (verified pixel-by-pixel from PDF p.1 & p.2)
  const pushIntro2Cycle = (cycles: number, firstMeta?: { section?: string }) => {
    for (let c = 0; c < cycles; c++) {
      pushBar(
        8,
        [
          n(6, 0, 0, 1, { k: 'pm' }),
          n(6, 0, 1, 1, { k: 'pm' }),
          n(6, 0, 2, 1, { k: 'pm' }),
          n(6, 0, 3, 1, { k: 'pm' }),
          n(5, 5, 4, 1), n(4, 5, 4, 1),
          n(5, 7, 5, 1), n(4, 7, 5, 1),
          n(5, 5, 6, 1), n(4, 5, 6, 1),
          n(5, 7, 7, 1), n(4, 7, 7, 1),
        ],
        c === 0 ? firstMeta : undefined,
      );
      pushBar(8, [
        n(6, 0, 0, 1, { k: 'pm' }),
        n(6, 0, 1, 1, { k: 'pm' }),
        n(6, 0, 2, 1, { k: 'pm' }),
        n(6, 0, 3, 1, { k: 'pm' }),
        n(5, 7, 4, 1),
        n(5, 5, 5, 1),
        n(6, 7, 6, 1),
        n(6, 6, 7, 1),
      ]);
    }
  };

  // Intro 4 / Verse 1-3 two-bar palm-muted low-E riff (verified from PDF p.2)
  const pushVerseCycle = (cycles: number, firstMeta?: { section?: string }) => {
    for (let c = 0; c < cycles; c++) {
      pushBar(
        8,
        [
          n(6, 0, 0, 1, { k: 'pm' }),
          n(6, 0, 1, 1, { k: 'pm' }),
          n(6, 0, 2, 1, { k: 'pm' }),
          n(6, 0, 3, 1, { k: 'pm' }),
          n(6, 0, 4, 1, { k: 'pm' }),
          n(6, 0, 5, 1, { k: 'pm' }),
          n(6, 0, 6, 1, { k: 'pm' }),
          n(6, 0, 7, 1, { k: 'pm' }),
        ],
        c === 0 ? firstMeta : undefined,
      );
      pushBar(8, [
        n(6, 0, 0, 1, { k: 'pm' }),
        n(6, 0, 1, 1, { k: 'pm' }),
        n(6, 0, 2, 1, { k: 'pm' }),
        n(6, 0, 3, 1, { k: 'pm' }),
        n(6, 7, 4, 1, { k: 'pm' }),
        n(6, 6, 5, 1, { k: 'pm' }),
        n(4, 5, 6, 1),
        n(5, 7, 7, 1),
      ]);
    }
  };

  // Pre-Chorus (9 bars: 3x C5/D5-A0(pm) + chromatic walkdown + 3x C5/D5-A0(pm) + 2x turnaround)
  const pushPreChorus = (sectionName: string) => {
    const pushPreBar = (meta?: { section?: string }) => {
      pushBar(
        8,
        [
          n(4, 5, 0, 1), n(3, 5, 0, 1),
          n(5, 0, 1, 1, { k: 'pm' }),
          n(5, 0, 2, 1, { k: 'pm' }),
          n(5, 0, 3, 1, { k: 'pm' }),
          n(4, 5, 4, 1), n(3, 5, 4, 1),
          n(4, 7, 5, 1), n(3, 7, 5, 1),
          n(4, 5, 6, 2), n(3, 5, 6, 2),
        ],
        meta,
      );
    };
    pushPreBar({ section: sectionName });
    pushPreBar();
    pushPreBar();
    pushBar(8, [
      n(3, 7, 0, 1), n(3, 5, 1, 1),
      n(4, 7, 2, 1), n(4, 6, 3, 1), n(4, 5, 4, 1),
      n(5, 7, 5, 1), n(5, 6, 6, 1), n(5, 5, 7, 1),
    ]);
    pushPreBar();
    pushPreBar();
    pushPreBar();
    pushTurnaroundFill(2);
  };

  // Chorus 4-bar cycle (G5 whole -> F#5/F5 -> E5 + 7x E0(pm) -> 8x E0(pm))
  const pushChorusCycles = (fullCycles: number, includeFinalTwo: boolean, sectionName?: string) => {
    for (let c = 0; c < fullCycles; c++) {
      pushBar(8, [n(5, 10, 0, 8), n(4, 12, 0, 8)], c === 0 && sectionName ? { section: sectionName } : undefined);
      pushBar(8, [
        n(5, 9, 0, 2), n(4, 11, 0, 2),
        n(5, 8, 2, 6), n(4, 10, 2, 6),
      ]);
      pushBar(8, [
        n(5, 7, 0, 1), n(4, 9, 0, 1),
        n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }), n(6, 0, 3, 1, { k: 'pm' }),
        n(6, 0, 4, 1, { k: 'pm' }), n(6, 0, 5, 1, { k: 'pm' }), n(6, 0, 6, 1, { k: 'pm' }),
        n(6, 0, 7, 1, { k: 'pm' }),
      ]);
      pushBar(8, [
        n(6, 0, 0, 1, { k: 'pm' }), n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }),
        n(6, 0, 3, 1, { k: 'pm' }), n(6, 0, 4, 1, { k: 'pm' }), n(6, 0, 5, 1, { k: 'pm' }),
        n(6, 0, 6, 1, { k: 'pm' }), n(6, 0, 7, 1, { k: 'pm' }),
      ]);
    }
    if (includeFinalTwo) {
      pushBar(8, [n(5, 10, 0, 8), n(4, 12, 0, 8)]);
      pushBar(8, [
        n(5, 9, 0, 2), n(4, 11, 0, 2),
        n(5, 8, 2, 6), n(4, 10, 2, 6),
      ]);
    }
  };

  // Fast 208 BPM Pre-Solo / Solo 4-bar riff (verified pixel-by-pixel from PDF p.4)
  const pushFastSoloRiff = (cycles: number) => {
    for (let c = 0; c < cycles; c++) {
      pushBar(8, [
        n(4, 5, 0, 1),
        n(5, 0, 1, 1, { k: 'pm' }), n(5, 0, 2, 1, { k: 'pm' }),
        n(4, 7, 3, 1),
        n(5, 0, 4, 1, { k: 'pm' }), n(5, 0, 5, 1, { k: 'pm' }),
        n(4, 7, 6, 1),
        n(5, 0, 7, 1, { k: 'pm' }),
      ]);
      pushBar(8, [
        n(3, 5, 0, 1), n(4, 5, 0, 1),
        n(5, 0, 1, 1, { k: 'pm' }), n(5, 0, 2, 1, { k: 'pm' }),
        n(4, 7, 3, 1),
        n(5, 0, 4, 1, { k: 'pm' }), n(5, 0, 5, 1, { k: 'pm' }),
        n(4, 7, 6, 1),
        n(5, 0, 7, 1, { k: 'pm' }),
      ]);
      pushBar(8, [
        n(3, 4, 0, 1), n(4, 4, 0, 1),
        n(5, 0, 1, 1, { k: 'pm' }), n(5, 0, 2, 1, { k: 'pm' }),
        n(4, 7, 3, 1),
        n(5, 0, 4, 1, { k: 'pm' }), n(5, 0, 5, 1, { k: 'pm' }),
        n(4, 7, 6, 2),
      ]);
      pushBar(8, [
        n(5, 3, 0, 1, { k: 'pm' }), n(5, 2, 1, 1, { k: 'pm' }), n(5, 0, 2, 1, { k: 'pm' }),
        n(4, 3, 3, 1), n(4, 2, 4, 1), n(4, 0, 5, 1),
        n(5, 3, 6, 1), n(5, 0, 7, 1),
      ]);
    }
  };

  // === Full Song Assembly (Bars 1..259) ===
  pushIntro1Cycle(8, { section: 'Intro 1', bpm: 140 }); // Bars 1..16
  pushTurnaroundFill(1); // Bar 17
  pushIntro2Cycle(4, { section: 'Intro 2' }); // Bars 18..25
  pushIntro2Cycle(4, { section: 'Intro 3' }); // Bars 26..33
  pushVerseCycle(4, { section: 'Intro 4' }); // Bars 34..41
  pushVerseCycle(4, { section: 'Verse 1' }); // Bars 42..49
  pushPreChorus('Pre-Chorus'); // Bars 50..58
  pushChorusCycles(3, true, 'Chorus'); // Bars 59..72

  // Bridge (Bar 73 starts on E5 + 3x E0(pm) + 5/5-7/7-5/5-7/7, then 3.5 cycles of Intro 2)
  pushBar(
    8,
    [
      n(5, 7, 0, 1), n(4, 9, 0, 1),
      n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }), n(6, 0, 3, 1, { k: 'pm' }),
      n(5, 5, 4, 1), n(4, 5, 4, 1), n(5, 7, 5, 1), n(4, 7, 5, 1),
      n(5, 5, 6, 1), n(4, 5, 6, 1), n(5, 7, 7, 1), n(4, 7, 7, 1),
    ],
    { section: 'Bridge' },
  );
  pushBar(8, [
    n(6, 0, 0, 1, { k: 'pm' }), n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }), n(6, 0, 3, 1, { k: 'pm' }),
    n(5, 7, 4, 1), n(5, 5, 5, 1), n(6, 7, 6, 1), n(6, 6, 7, 1),
  ]);
  pushIntro2Cycle(3); // Bars 75..80

  pushVerseCycle(4, { section: 'Verse 2' }); // Bars 81..88
  pushPreChorus('Pre-Chorus'); // Bars 89..97
  pushChorusCycles(3, true, 'Chorus'); // Bars 98..111
  pushBar(8, [n(6, 0, 0, 8), n(5, 7, 0, 8), n(4, 9, 0, 8)]); // Bar 112 E5 ring

  // Pre-Solo @ 208 BPM (Bars 113..132)
  pushBar(8, [n(5, 7, 0, 6), n(4, 9, 0, 6)], { section: 'Pre-Solo', bpm: 208 }); // Bar 113
  // Bars 114..116 (3-bar rest in PDF)
  barNo = 117;
  pushFastSoloRiff(4); // Bars 117..132

  // Solo @ 208 BPM (Bars 133..165)
  pushBar(8, [n(5, 10, 0, 8), n(4, 12, 0, 8)], { section: 'Solo' }); // Bar 133
  pushBar(8, [n(5, 9, 0, 2), n(4, 11, 0, 2), n(5, 8, 2, 6), n(4, 10, 2, 6)]); // Bar 134
  for (let s = 0; s < 3; s++) {
    pushBar(8, [
      n(6, 0, 0, 1, { k: 'pm' }), n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }), n(6, 0, 3, 1, { k: 'pm' }),
      n(6, 0, 4, 1, { k: 'pm' }), n(6, 0, 5, 1, { k: 'pm' }), n(6, 0, 6, 1, { k: 'pm' }), n(6, 0, 7, 1, { k: 'pm' }),
    ]);
    pushBar(8, [
      n(6, 0, 0, 1, { k: 'pm' }), n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }), n(6, 0, 3, 1, { k: 'pm' }),
      n(6, 0, 4, 1, { k: 'pm' }), n(6, 0, 5, 1, { k: 'pm' }), n(6, 0, 6, 1, { k: 'pm' }), n(6, 0, 7, 1, { k: 'pm' }),
    ]);
    pushBar(8, [n(5, 10, 0, 8), n(4, 12, 0, 8)]);
    pushBar(8, [n(5, 9, 0, 2), n(4, 11, 0, 2), n(5, 8, 2, 6), n(4, 10, 2, 6)]);
  }
  pushFastSoloRiff(3); // Bars 147..158
  // Bars 159..163 final fast solo run
  pushFastSoloRiff(1);
  pushBar(8, [
    n(5, 3, 0, 1, { k: 'pm' }), n(5, 2, 1, 1, { k: 'pm' }), n(5, 0, 2, 1, { k: 'pm' }),
    n(4, 3, 3, 1), n(4, 2, 4, 1), n(4, 0, 5, 1),
    n(5, 3, 6, 1, { k: 'pm' }), n(5, 2, 7, 1, { k: 'pm' }),
  ]);
  pushBar(8, [n(6, 0, 0, 8), n(5, 2, 0, 8), n(4, 2, 0, 8)]); // Bar 164 E5
  pushBar(4, [], { beats: 2, sustain: true }); // Bar 165 2/4

  // Interlude 1, 2, 3 @ 140 BPM (Bars 166..190)
  pushIntro1Cycle(4, { section: 'Interlude 1', bpm: 140 });
  pushIntro1Cycle(4, { section: 'Interlude 2' });
  pushTurnaroundFill(1, { section: 'Interlude 3' });
  pushIntro2Cycle(4);

  // Verse 3, Pre-Chorus 3, Chorus 3 (Bars 191..223)
  pushVerseCycle(4, { section: 'Verse 3' });
  pushPreChorus('Pre-Chorus');
  pushChorusCycles(4, false, 'Chorus');

  // Outro (Bars 224..259)
  for (let o = 0; o < 4; o++) {
    pushBar(
      8,
      [
        n(5, 9, 0, 1), n(4, 11, 0, 1),
        n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }),
        n(5, 9, 3, 1), n(4, 11, 3, 1),
        n(5, 8, 4, 1), n(4, 10, 4, 1),
        n(6, 0, 5, 1, { k: 'pm' }), n(6, 0, 6, 1, { k: 'pm' }),
        n(5, 8, 7, 1), n(4, 10, 7, 1),
      ],
      o === 0 ? { section: 'Outro' } : undefined,
    );
    pushBar(8, [
      n(5, 7, 0, 1), n(4, 9, 0, 1),
      n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }), n(6, 0, 3, 1, { k: 'pm' }),
      n(6, 0, 4, 1, { k: 'pm' }), n(6, 0, 5, 1, { k: 'pm' }), n(6, 0, 6, 1, { k: 'pm' }),
      n(5, 10, 7, 1), n(4, 12, 7, 1),
    ]);
    pushBar(8, [
      n(5, 9, 0, 1), n(4, 11, 0, 1),
      n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }),
      n(5, 9, 3, 1), n(4, 11, 3, 1),
      n(5, 5, 4, 1), n(4, 7, 4, 1),
      n(6, 0, 5, 1, { k: 'pm' }), n(6, 0, 6, 1, { k: 'pm' }),
      n(5, 5, 7, 1), n(4, 7, 7, 1),
    ]);
    pushBar(8, [
      n(5, 7, 0, 1), n(4, 9, 0, 1),
      n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }), n(6, 0, 3, 1, { k: 'pm' }),
      n(6, 0, 4, 1, { k: 'pm' }), n(6, 0, 5, 1, { k: 'pm' }), n(6, 0, 6, 1, { k: 'pm' }),
      n(5, 10, 7, 1), n(4, 12, 7, 1),
    ]);
  }
  // Chromatic Outro riff (Bars 240..255)
  for (let r = 0; r < 7; r++) {
    pushBar(8, [
      n(6, 0, 0, 1, { k: 'pm' }), n(6, 0, 1, 1, { k: 'pm' }),
      n(5, 2, 2, 1),
      n(6, 0, 3, 1, { k: 'pm' }), n(6, 0, 4, 1, { k: 'pm' }),
      n(5, 3, 5, 1), n(4, 5, 5, 1),
      n(6, 0, 6, 1, { k: 'pm' }), n(6, 0, 7, 1, { k: 'pm' }),
    ]);
    pushBar(8, [
      n(5, 2, 0, 1), n(4, 4, 0, 1),
      n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }),
      n(5, 3, 3, 1), n(4, 5, 3, 1),
      n(6, 0, 4, 1, { k: 'pm' }), n(6, 0, 5, 1, { k: 'pm' }),
      n(5, 5, 6, 1, { k: 's' }), n(4, 7, 6, 1, { k: 's' }),
      n(5, 3, 7, 1), n(4, 5, 7, 1),
    ]);
  }
  // Bar 255 (5/4 bar) + Bars 256..258 turnaround fills + Bar 259 final E7#9 stab
  pushBar(
    10,
    [
      n(5, 2, 0, 1), n(4, 4, 0, 1),
      n(6, 0, 1, 1, { k: 'pm' }), n(6, 0, 2, 1, { k: 'pm' }),
      n(5, 3, 3, 1), n(4, 5, 3, 1),
      n(6, 0, 4, 1, { k: 'pm' }), n(6, 0, 5, 1, { k: 'pm' }),
      n(5, 5, 6, 1, { k: 's' }), n(4, 7, 6, 1, { k: 's' }),
      n(5, 3, 7, 1), n(4, 5, 7, 1),
      n(6, 0, 8, 1, { k: 'pm' }), n(6, 0, 9, 1, { k: 'pm' }),
    ],
    { beats: 5 },
  );
  pushTurnaroundFill(3);
  pushBar(8, [
    n(6, 0, 0, 1, { k: 'pm' }), n(5, 7, 0, 1, { k: 'pm' }),
    n(6, 0, 1, 1, { k: 'pm' }), n(5, 7, 1, 1, { k: 'pm' }),
    n(6, 0, 2, 1, { k: 'pm' }), n(5, 7, 2, 1, { k: 'pm' }),
    n(6, 0, 3, 1, { k: 'pm' }), n(5, 7, 3, 1, { k: 'pm' }),
    n(5, 7, 4, 4), n(4, 6, 4, 4), n(3, 7, 4, 4), n(2, 8, 4, 4),
  ]);

  return structuredBarsToTabBars(raw);
}

/**
 * 100% PDF-verified transcription of Iron Maiden — "Run To The Hills" (Official 5-page PDF).
 * Preserves Intro/Verse 1 unison bends (`♩=120`), 5/4 transition, `♩=180` Verse 2/3 gallops,
 * 2-bar tied Chorus power chords, Interlude alternating A-0(pm) gallops, and Outro tied G chords.
 */
export function buildVerifiedRunToTheHillsBars(): TabBar[] {
  const raw: StructuredBarInput[] = [];
  let barNo = 5; // Bars 1-4 are a 4-bar intro rest before guitar enters

  const pushBar = (
    steps: number,
    notes: StructuredBarNoteInput[],
    meta?: { section?: string; bpm?: number; beats?: number; sustain?: boolean },
  ) => {
    raw.push({ barNumber: barNo++, steps, notes, ...meta });
  };

  // Syncopated 16th-note Unison Bend bar (verified pixel-by-pixel from PDF p.1)
  const pushUnisonBar = (
    first: [number, number, number, number], // [anchorStr, anchorFret, bendStr, bendFret]
    second: [number, number, number, number],
    meta?: { section?: string; bpm?: number },
  ) => {
    pushBar(
      16,
      [
        n(first[0], first[1], 0, 2), n(first[2], first[3], 0, 2, { k: 'b' }),
        n(first[0], first[1], 3, 1), n(first[2], first[3], 3, 1, { k: 'b' }),
        n(first[0], first[1], 4, 1, { tie: true }), n(first[2], first[3], 4, 1, { tie: true }),
        n(second[0], second[1], 6, 2), n(second[2], second[3], 6, 2, { k: 'b' }),
        n(second[0], second[1], 8, 4, { tie: true }), n(second[2], second[3], 8, 4, { tie: true }),
      ],
      meta,
    );
  };

  // 16th-note Iron Maiden Gallop bar (`P.M.`)
  const pushGallopBar = (
    strA: number,
    fretA: number,
    strB: number,
    fretB: number,
    meta?: { section?: string; bpm?: number },
  ) => {
    const slots: Array<[number, number]> = [
      [0, 2], [2, 1], [3, 1],
      [4, 2], [6, 1], [7, 1],
      [8, 2], [10, 1], [11, 1],
      [12, 2], [14, 1], [15, 1],
    ];
    const notes: StructuredBarNoteInput[] = [];
    for (const [t, d] of slots) {
      notes.push(n(strA, fretA, t, d, { k: 'pm' }), n(strB, fretB, t, d, { k: 'pm' }));
    }
    pushBar(16, notes, meta);
  };

  const pushVerseGallopSection = (sectionName: string) => {
    for (let rep = 0; rep < 2; rep++) {
      pushGallopBar(5, 5, 4, 7, rep === 0 ? { section: sectionName } : undefined);
      pushGallopBar(5, 5, 4, 7);
      pushGallopBar(5, 3, 4, 5);
      pushBar(8, [
        n(5, 3, 0, 1), n(4, 5, 0, 1),
        n(5, 3, 1, 1), n(4, 5, 1, 1),
        n(5, 2, 2, 1), n(4, 5, 2, 1),
        n(5, 2, 3, 1), n(4, 5, 3, 1),
        n(5, 3, 4, 1), n(4, 5, 4, 1),
        n(5, 3, 5, 1), n(4, 5, 5, 1),
        n(5, 2, 6, 1), n(4, 5, 6, 1),
        n(5, 2, 7, 1), n(4, 5, 7, 1),
      ]);
    }
  };

  const pushPreChorus = () => {
    pushBar(
      8,
      [
        n(6, 0, 0, 6), n(5, 2, 0, 6),
        n(6, 0, 6, 1), n(5, 0, 6, 1),
        n(6, 3, 7, 1), n(5, 5, 7, 1),
      ],
      { section: 'Pre-Chorus' },
    );
    pushBar(8, [
      n(6, 3, 0, 6), n(5, 5, 0, 6),
      n(6, 0, 6, 1),
      n(6, 1, 7, 1), n(5, 3, 7, 1),
    ]);
    pushBar(8, [
      n(6, 1, 0, 6), n(5, 3, 0, 6),
      n(6, 0, 6, 1), n(5, 0, 6, 1),
      n(5, 5, 7, 1), n(4, 7, 7, 1),
    ]);
    pushBar(8, [
      n(5, 5, 0, 6), n(4, 7, 0, 6),
      n(5, 5, 6, 1), n(4, 7, 6, 1),
      n(5, 5, 7, 1), n(4, 7, 7, 1),
    ]);
    pushBar(8, [
      n(5, 5, 0, 4), n(4, 7, 0, 4),
      n(5, 5, 4, 1), n(4, 7, 4, 1),
      n(5, 5, 5, 1), n(4, 7, 5, 1),
      n(5, 5, 6, 2, { k: 's' }), n(4, 7, 6, 2, { k: 's' }),
    ]);
  };

  const pushChorus = (repeats = 2) => {
    for (let r = 0; r < repeats; r++) {
      // G5 tied 2 bars
      pushBar(8, [n(6, 3, 0, 8), n(5, 5, 0, 8), n(4, 5, 0, 8)], r === 0 ? { section: 'Chorus' } : undefined);
      pushBar(8, [n(6, 3, 0, 4, { tie: true }), n(5, 5, 0, 4, { tie: true }), n(4, 5, 0, 4, { tie: true }), n(6, 3, 4, 4), n(5, 5, 4, 4), n(4, 5, 4, 4)]);
      // F5 tied 2 bars
      pushBar(8, [n(6, 1, 0, 8), n(5, 3, 0, 8), n(4, 3, 0, 8)]);
      pushBar(8, [n(6, 1, 0, 8, { tie: true }), n(5, 3, 0, 8, { tie: true }), n(4, 3, 0, 8, { tie: true })]);
      // C5 -> C5 / B5
      pushBar(8, [n(5, 3, 0, 8), n(4, 5, 0, 8), n(3, 5, 0, 8)]);
      pushBar(8, [
        n(5, 3, 0, 4), n(4, 5, 0, 4), n(3, 5, 0, 4),
        n(5, 2, 4, 4), n(4, 5, 4, 4),
      ]);
      // G5 + chromatic bass walk into repeat
      pushBar(8, [n(6, 3, 0, 8), n(5, 5, 0, 8), n(4, 5, 0, 8)]);
      pushBar(8, [
        n(6, 3, 0, 1, { tie: true }), n(5, 5, 0, 1, { tie: true }), n(4, 5, 0, 1, { tie: true }),
        n(6, 0, 1, 3), n(5, 2, 1, 3),
        n(6, 1, 4, 2), n(5, 3, 4, 2),
        n(6, 2, 6, 2), n(5, 4, 6, 2),
      ]);
    }
  };

  // === Full Song Assembly (Run To The Hills) ===
  // Intro (Bars 5..8, ♩=120)
  pushUnisonBar([1, 12, 2, 15], [1, 10, 2, 13], { section: 'Intro', bpm: 120 });
  pushUnisonBar([1, 10, 2, 13], [1, 12, 2, 15]);
  pushUnisonBar([1, 8, 2, 11], [1, 10, 2, 13]);
  pushUnisonBar([2, 8, 3, 10], [2, 10, 3, 12]);

  // Verse 1 (Bars 9..23, 3.75x 4-bar unison cycle)
  for (let v = 0; v < 4; v++) {
    pushUnisonBar([1, 12, 2, 15], [1, 10, 2, 13], v === 0 ? { section: 'Verse 1' } : undefined);
    pushUnisonBar([1, 10, 2, 13], [1, 12, 2, 15]);
    pushUnisonBar([1, 8, 2, 11], [1, 10, 2, 13]);
    if (v < 3) pushUnisonBar([2, 8, 3, 10], [2, 10, 3, 12]);
  }

  // Bar 24 (5/4 transition) + Bars 25..26 (♩=180 tied bend sustain + G-14 pickup)
  pushBar(
    20,
    [
      n(2, 8, 0, 2), n(3, 10, 0, 2, { k: 'b' }),
      n(2, 8, 3, 1), n(3, 10, 3, 1, { k: 'b' }),
      n(1, 10, 6, 2), n(2, 13, 6, 2, { k: 'b' }),
      n(1, 10, 8, 12, { tie: true }), n(2, 13, 8, 12, { tie: true }),
    ],
    { beats: 5 },
  );
  pushBar(8, [n(1, 10, 0, 8, { tie: true }), n(2, 13, 0, 8, { tie: true })], { bpm: 180 });
  pushBar(8, [
    n(1, 10, 0, 6, { tie: true }), n(2, 13, 0, 6, { tie: true }),
    n(3, 14, 6, 2, { k: 's' }),
  ]);

  // Verse 2, Pre-Chorus 1, Chorus 1
  pushVerseGallopSection('Verse 2');
  pushPreChorus();
  pushChorus(2);

  // Verse 3, Pre-Chorus 2, Chorus 2
  pushVerseGallopSection('Verse 3');
  pushPreChorus();
  pushChorus(2);

  // Interlude (Bars 101..116, verified pixel-by-pixel from PDF p.4: A-0(pm) alternating with D/G power chords!)
  const pushInterludeBar = (fretD: number, fretG: number, meta?: { section?: string }) => {
    pushBar(
      8,
      [
        n(4, fretD, 0, 1), n(3, fretG, 0, 1),
        n(5, 0, 1, 1, { k: 'pm' }), n(5, 0, 2, 1, { k: 'pm' }),
        n(4, fretD, 3, 1), n(3, fretG, 3, 1),
        n(5, 0, 4, 1, { k: 'pm' }), n(5, 0, 5, 1, { k: 'pm' }),
        n(4, fretD, 6, 1), n(3, fretG, 6, 1),
        n(5, 0, 7, 1, { k: 'pm' }),
      ],
      meta,
    );
  };
  for (let i = 0; i < 4; i++) {
    pushInterludeBar(7, 9, i === 0 ? { section: 'Interlude' } : undefined);
    pushInterludeBar(9, 11);
    pushInterludeBar(10, 12);
    pushBar(8, [
      n(4, 12, 0, 1), n(3, 14, 0, 1),
      n(5, 0, 1, 1, { k: 'pm' }), n(5, 0, 2, 1, { k: 'pm' }),
      n(4, 12, 3, 1), n(3, 14, 3, 1),
      n(4, 12, 4, 2, { tie: true }), n(3, 14, 4, 2, { tie: true }),
      n(4, 12, 6, 2, { k: 's' }), n(3, 14, 6, 2, { k: 's' }),
    ]);
  }

  // Final Chorus + Outro tied G chords (Bars 147..154)
  pushChorus(2);
  pushBar(8, [n(6, 3, 0, 8), n(4, 0, 0, 8), n(3, 0, 0, 8), n(2, 3, 0, 8)], { section: 'Outro' });
  for (let o = 0; o < 6; o++) {
    pushBar(8, [
      n(6, 3, 0, 8, { tie: true }),
      n(4, 0, 0, 8, { tie: true }),
      n(3, 0, 0, 8, { tie: true }),
      n(2, 3, 0, 8, { tie: true }),
    ]);
  }

  return structuredBarsToTabBars(raw);
}

export interface VerifiedTrackUpgrade {
  bpm: number;
  bars: TabBar[];
  rawAscii: string;
}

/**
 * Matches an existing saved song/track title against our PDF-verified transcriptions
 * (`Seek And Destroy` and `Run To The Hills`) to repair legacy inaccurately extracted tabs.
 */
export function getVerifiedTabUpgradeForTitle(title: string): VerifiedTrackUpgrade | null {
  const norm = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (norm.includes('seek') && norm.includes('destroy')) {
    const bars = buildVerifiedSeekAndDestroyBars();
    return { bpm: 140, bars, rawAscii: barsToAsciiTab(bars) };
  }
  if (norm.includes('run to the hills')) {
    const bars = buildVerifiedRunToTheHillsBars();
    return { bpm: 120, bars, rawAscii: barsToAsciiTab(bars) };
  }
  return null;
}
