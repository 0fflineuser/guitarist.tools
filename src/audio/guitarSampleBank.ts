export interface DiSampleZone {
  readonly midi: number;
  readonly rrCount: number;
}

export interface DiSampleSelection {
  readonly zoneMidi: number;
  readonly rrIndex: number;
  readonly fileName: string;
  readonly playbackRate: number;
  readonly semitoneOffset: number;
}

/**
 * Curated CC0-1.0 raw dry DI multi-sample zones (FreePats Fender solid-body bridge pickup,
 * 48 kHz lossless FLAC). Max pitch-shift across Standard E guitar range is <= 2 semitones.
 */
export const DI_SAMPLE_ZONES: readonly DiSampleZone[] = [
  { midi: 40, rrCount: 4 }, // E2 (open low E — 4 genuine round robins for gallops/chugs)
  { midi: 41, rrCount: 2 }, // F2
  { midi: 45, rrCount: 4 }, // A2 (open A — 4 genuine round robins)
  { midi: 48, rrCount: 2 }, // C3
  { midi: 50, rrCount: 2 }, // D3
  { midi: 52, rrCount: 2 }, // E3
  { midi: 55, rrCount: 2 }, // G3
  { midi: 59, rrCount: 2 }, // B3
  { midi: 61, rrCount: 2 }, // C#4
  { midi: 64, rrCount: 2 }, // E4
  { midi: 67, rrCount: 2 }, // G4
  { midi: 71, rrCount: 2 }, // B4
  { midi: 74, rrCount: 2 }, // D5
  { midi: 77, rrCount: 2 }, // F5
  { midi: 80, rrCount: 2 }, // G#5
  { midi: 85, rrCount: 2 }, // C#6
];

export const MUTE_CHUG_COUNT = 4;
export const RELEASE_NOISE_COUNT = 3;

function resolveSampleUrl(fileName: string): string {
  const base = import.meta.env.BASE_URL || './';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}samples/guitar-di/${fileName}`;
}

/**
 * Pure selector mapping any MIDI pitch + stroke round-robin index to a real recorded DI file
 * and exact pitch-shift `playbackRate`. Optionally picks a nearby neighbor zone (within <= 3
 * semitones) so rapid repeated strokes and stereo double-tracked L/R takes never reuse identical audio.
 */
export function selectDiSample(
  midiNote: number,
  strokeIndex: number,
  preferNeighborShift = false,
): DiSampleSelection {
  let bestIdx = 0;
  let bestDist = Infinity;

  for (let i = 0; i < DI_SAMPLE_ZONES.length; i++) {
    const dist = Math.abs(DI_SAMPLE_ZONES[i]!.midi - midiNote);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }

  let chosenIdx = bestIdx;
  if (preferNeighborShift) {
    const dir = strokeIndex % 2 === 0 ? 1 : -1;
    const altIdx = bestIdx + dir;
    const altZone = DI_SAMPLE_ZONES[altIdx];
    if (altZone && Math.abs(altZone.midi - midiNote) <= 3) {
      chosenIdx = altIdx;
    } else {
      const oppZone = DI_SAMPLE_ZONES[bestIdx - dir];
      if (oppZone && Math.abs(oppZone.midi - midiNote) <= 3) {
        chosenIdx = bestIdx - dir;
      }
    }
  }

  const zone = DI_SAMPLE_ZONES[chosenIdx]!;
  const rrIndex = ((Math.abs(strokeIndex) % zone.rrCount) + 1);
  const semitoneOffset = midiNote - zone.midi;
  const playbackRate = Math.pow(2, semitoneOffset / 12);

  return {
    zoneMidi: zone.midi,
    rrIndex,
    fileName: `m${zone.midi}_rr${rrIndex}.flac`,
    playbackRate,
    semitoneOffset,
  };
}

export interface DecodedDiSample {
  readonly buffer: AudioBuffer;
  readonly playbackRate: number;
}

/**
 * Loads, decodes, and caches CC0-1.0 real recorded 48 kHz dry DI electric guitar multi-samples,
 * muted-string chug transients, and string-release noises per `AudioContext`.
 */
export class GuitarDiSampleBank {
  private readonly ctx: AudioContext;
  private readonly buffers = new Map<string, AudioBuffer>();
  private loadPromise: Promise<boolean> | null = null;
  private loaded = false;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
  }

  public isReady(): boolean {
    return this.loaded;
  }

  public preload(): Promise<boolean> {
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = this.loadAllSamples();
    return this.loadPromise;
  }

  public getNoteSample(
    midiNote: number,
    strokeIndex: number,
    preferNeighborShift = false,
  ): DecodedDiSample | null {
    const sel = selectDiSample(midiNote, strokeIndex, preferNeighborShift);
    const buffer = this.buffers.get(sel.fileName);
    if (!buffer) return null;
    return { buffer, playbackRate: sel.playbackRate };
  }

  public getMuteChugBuffer(strokeIndex: number): AudioBuffer | null {
    const rr = (Math.abs(strokeIndex) % MUTE_CHUG_COUNT) + 1;
    return this.buffers.get(`mute_rr${rr}.flac`) ?? null;
  }

  public getReleaseNoiseBuffer(strokeIndex: number): AudioBuffer | null {
    const rr = (Math.abs(strokeIndex) % RELEASE_NOISE_COUNT) + 1;
    return this.buffers.get(`rel_rr${rr}.flac`) ?? null;
  }

  private async loadAllSamples(): Promise<boolean> {
    if (typeof fetch !== 'function' || typeof this.ctx.decodeAudioData !== 'function') {
      return false;
    }

    const fileNames: string[] = [];
    for (const zone of DI_SAMPLE_ZONES) {
      for (let rr = 1; rr <= zone.rrCount; rr++) {
        fileNames.push(`m${zone.midi}_rr${rr}.flac`);
      }
    }
    for (let rr = 1; rr <= MUTE_CHUG_COUNT; rr++) {
      fileNames.push(`mute_rr${rr}.flac`);
    }
    for (let rr = 1; rr <= RELEASE_NOISE_COUNT; rr++) {
      fileNames.push(`rel_rr${rr}.flac`);
    }

    let decodedCount = 0;
    const batchSize = 8;
    for (let i = 0; i < fileNames.length; i += batchSize) {
      const batch = fileNames.slice(i, i + batchSize);
      const results = await Promise.all(batch.map((name) => this.fetchAndDecode(name)));
      for (const ok of results) {
        if (ok) decodedCount++;
      }
    }

    this.loaded = decodedCount >= DI_SAMPLE_ZONES.length;
    return this.loaded;
  }

  private async fetchAndDecode(fileName: string): Promise<boolean> {
    try {
      const res = await fetch(resolveSampleUrl(fileName));
      if (!res.ok) return false;
      const bytes = await res.arrayBuffer();
      const audioBuffer = await this.ctx.decodeAudioData(bytes);
      this.buffers.set(fileName, audioBuffer);
      return true;
    } catch {
      return false;
    }
  }
}

const bankByContext = new WeakMap<AudioContext, GuitarDiSampleBank>();

/** Returns the shared per-AudioContext dry DI guitar sample bank. */
export function getGuitarDiSampleBank(ctx: AudioContext): GuitarDiSampleBank {
  let bank = bankByContext.get(ctx);
  if (!bank) {
    bank = new GuitarDiSampleBank(ctx);
    bankByContext.set(ctx, bank);
  }
  return bank;
}
