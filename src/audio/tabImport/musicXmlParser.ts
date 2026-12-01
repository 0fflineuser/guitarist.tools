/**
 * Tier 0: Lossless MusicXML (.musicxml / .xml) guitar tablature parser.
 * Zero external dependencies — parses standard `<score-partwise>` tuning, tempo, sections,
 * measures, beats, `<technical><string>` + `<fret>`, ties, hammer-ons, pull-offs, bends, slides.
 */
import {
  barsToAsciiTab,
  structuredBarsToTabBars,
  type StructuredBarInput,
  type StructuredBarNoteInput,
  type TabBar,
} from '../../domain/tabModel';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  normalizeGuitarTuning,
  type GuitarTuningConfig,
} from '../../domain/tuning';

export interface NativeTabParseResult {
  readonly title?: string;
  readonly artist?: string;
  readonly bpm: number;
  readonly tuning: GuitarTuningConfig;
  readonly bars: TabBar[];
  readonly ascii: string;
  readonly format: 'musicxml' | 'guitarpro';
}

const STEP_TO_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

function firstTagText(xml: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(xml);
  return m ? decodeXmlEntities(m[1]!.trim()) : undefined;
}

function allTagBlocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) out.push(m[0]);
  return out;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseTuningFromAttributes(xml: string): GuitarTuningConfig {
  const tuningBlocks = allTagBlocks(xml, 'staff-tuning');
  if (tuningBlocks.length < 6 || tuningBlocks.length > 8) {
    return DEFAULT_GUITAR_TUNING_CONFIG;
  }

  const byLine: Array<{ line: number; midi: number }> = [];
  for (const blk of tuningBlocks) {
    const lineM = /line=["'](\d+)["']/i.exec(blk);
    const step = firstTagText(blk, 'tuning-step')?.toUpperCase();
    const octave = Number(firstTagText(blk, 'tuning-octave') ?? '4');
    const alter = Number(firstTagText(blk, 'tuning-alter') ?? '0');
    if (!step || !(step in STEP_TO_SEMITONE)) continue;
    const midi = (octave + 1) * 12 + STEP_TO_SEMITONE[step]! + alter;
    byLine.push({ line: lineM ? Number(lineM[1]) : byLine.length + 1, midi });
  }
  if (byLine.length < 6) return DEFAULT_GUITAR_TUNING_CONFIG;
  // MusicXML staff-tuning line=1 is lowest string, line=N is highest string -> sort descending to high-to-low
  byLine.sort((a, b) => b.line - a.line);
  const count = byLine.length as 6 | 7 | 8;
  return normalizeGuitarTuning({
    stringCount: count,
    presetId: 'custom',
    midiNotes: byLine.map((s) => s.midi),
  });
}

/** Parses a MusicXML `.musicxml` or `.xml` document into lossless playable `TabBar[]`. */
export function parseMusicXmlTab(xmlText: string): NativeTabParseResult {
  const title = firstTagText(xmlText, 'work-title') ?? firstTagText(xmlText, 'movement-title');
  const artist = firstTagText(xmlText, 'creator');
  const parts = allTagBlocks(xmlText, 'part');
  const targetPart =
    parts.find((p) => /<fret>/i.test(p)) ?? parts[0] ?? xmlText;

  const tuning = parseTuningFromAttributes(targetPart);
  const measures = allTagBlocks(targetPart, 'measure');
  if (measures.length === 0) {
    throw new Error('No <measure> elements found in MusicXML file.');
  }

  let divisions = 4;
  let currentBeats = 4;
  let initialBpm = 120;
  let foundInitialBpm = false;
  const structured: StructuredBarInput[] = [];

  for (let mIdx = 0; mIdx < measures.length; mIdx++) {
    const mXml = measures[mIdx]!;
    const divStr = firstTagText(mXml, 'divisions');
    if (divStr && Number(divStr) > 0) divisions = Number(divStr);

    const beatsStr = firstTagText(mXml, 'beats');
    if (beatsStr && Number(beatsStr) >= 1 && Number(beatsStr) <= 12) {
      currentBeats = Number(beatsStr);
    }

    let barBpm: number | undefined;
    const tempoAttr = /<sound[^>]*tempo=["']([\d.]+)["']/i.exec(mXml);
    const perMin = firstTagText(mXml, 'per-minute');
    const parsedTempo = tempoAttr ? Math.round(Number(tempoAttr[1])) : perMin ? Math.round(Number(perMin)) : undefined;
    if (parsedTempo && parsedTempo >= 40 && parsedTempo <= 260) {
      if (!foundInitialBpm) {
        initialBpm = parsedTempo;
        foundInitialBpm = true;
      }
      barBpm = parsedTempo;
    }

    const section = firstTagText(mXml, 'rehearsal') ?? firstTagText(mXml, 'words');
    const noteBlocks = allTagBlocks(mXml, 'note');
    const totalDivsInBar = Math.max(1, currentBeats * divisions);

    const rawEvents: Array<{
      divPos: number;
      divDur: number;
      s: number;
      f: number;
      tied: boolean;
      k?: string;
    }> = [];

    let cursorDiv = 0;
    let lastNonChordPos = 0;
    for (const nXml of noteBlocks) {
      const isChord = /<chord\s*\/?>/i.test(nXml);
      const isRest = /<rest\s*\/?>/i.test(nXml);
      const durVal = Math.max(1, Number(firstTagText(nXml, 'duration') ?? divisions));
      const pos = isChord ? lastNonChordPos : cursorDiv;
      if (!isChord) {
        lastNonChordPos = cursorDiv;
        cursorDiv += durVal;
      }
      if (isRest) continue;

      const strVal = firstTagText(nXml, 'string');
      const fretVal = firstTagText(nXml, 'fret');
      if (strVal === undefined || fretVal === undefined) continue;
      const s = Number(strVal);
      const f = Number(fretVal);
      if (!Number.isFinite(s) || !Number.isFinite(f) || s < 1 || s > tuning.stringCount || f < 0 || f > 24) {
        continue;
      }

      const tied = /<tie[^>]*type=["']stop["']/i.test(nXml) || /<tied[^>]*type=["']stop["']/i.test(nXml);
      let k: string | undefined;
      if (/<hammer-on\b/i.test(nXml)) k = 'h';
      else if (/<pull-off\b/i.test(nXml)) k = 'p';
      else if (/<bend\b/i.test(nXml)) k = 'b';
      else if (/<slide\b/i.test(nXml)) k = 's';
      else if (/<vibrato\b|<wavy-line\b/i.test(nXml)) k = 'v';
      else if (/<mute\b|P\.M\./i.test(nXml)) k = 'pm';

      rawEvents.push({ divPos: pos, divDur: durVal, s, f, tied, k });
    }

    const hasFineSubdiv = rawEvents.some((e) => (e.divPos * 2) % divisions !== 0 || e.divDur * 2 < divisions);
    const stepsPerBeat = hasFineSubdiv ? 4 : 2;
    const steps = currentBeats * stepsPerBeat;
    const notes: StructuredBarNoteInput[] = rawEvents.map((e) => {
      const t = Math.max(0, Math.min(steps - 1, Math.round((e.divPos / totalDivsInBar) * steps)));
      const d = Math.max(1, Math.min(steps - t, Math.round((e.divDur / totalDivsInBar) * steps)));
      return {
        s: e.s,
        f: e.f,
        t,
        d,
        ...(e.k ? { k: e.k } : {}),
        ...(e.tied ? { tie: true } : {}),
      };
    });

    structured.push({
      barNumber: mIdx + 1,
      beats: currentBeats,
      steps,
      notes,
      ...(section && section.length <= 28 ? { section } : {}),
      ...(barBpm ? { bpm: barBpm } : {}),
    });
  }

  const bars = structuredBarsToTabBars(structured, tuning);
  return {
    title,
    artist,
    bpm: initialBpm,
    tuning,
    bars,
    ascii: barsToAsciiTab(bars, tuning),
    format: 'musicxml',
  };
}
