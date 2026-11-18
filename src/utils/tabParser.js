import { NOTES } from './musicLogic';

/**
 * Parser for plain-text guitar tab, e.g.
 *
 *   e|-----0-----|
 *   B|---1---1---|
 *   G|-0-------0-|
 *   D|-----------|
 *   A|-3---------|
 *   E|-----------|
 *
 * Returns `{ events, tuning, systems }`, where each event is one column of the
 * tab: `{ type: 'notes', notes: [{ stringIndex, fret, midi }], technique }` or
 * `{ type: 'bar' }` for bar lines. Rhythm is not encoded in text tab, so only
 * the order of notes is kept.
 */

// High e first, like the tab itself.
export const STANDARD_TUNING = [64, 59, 55, 50, 45, 40];
const MAX_FRET = 24;

const NOTE_ALIASES = { DB: 1, EB: 3, GB: 6, AB: 8, BB: 10, 'E#': 5, 'B#': 0, FB: 4, CB: 11 };

function pitchClass(name) {
  const upper = name.toUpperCase();
  if (upper in NOTE_ALIASES) return NOTE_ALIASES[upper];
  const idx = NOTES.indexOf(upper);
  return idx === -1 ? null : idx;
}

// A tab line: optional string name, optional separator, then mostly dashes,
// fret numbers and technique symbols.
const TAB_LINE = /^\s*([A-Ga-g][#b]?)?\s*[|:]?\s*([-–—0-9hpbrxXs/\\~|()<>.*^=v\s]*)$/;

function splitLine(line) {
  const match = line.match(TAB_LINE);
  if (!match) return null;
  const body = match[2] || '';
  // Require a real tab body, not a sentence that happens to match.
  const dashes = (body.match(/[-–—]/g) || []).length;
  if (dashes < 3) return null;
  return { label: match[1] || null, body: body.replace(/[–—]/g, '-').replace(/\s+$/, '') };
}

/** Tuning from string labels, choosing the octave nearest standard tuning. */
function tuningFromLabels(labels) {
  if (labels.some((l) => !l)) return STANDARD_TUNING;
  const tuning = labels.map((label, i) => {
    const pc = pitchClass(label);
    if (pc === null) return null;
    const std = STANDARD_TUNING[i];
    const diff = (((pc - (std % 12)) % 12) + 12) % 12; // 0..11 upwards
    return diff > 6 ? std + diff - 12 : std + diff;
  });
  return tuning.some((t) => t === null) ? STANDARD_TUNING : tuning;
}

/** Tokenises one string line into fret numbers with their column positions. */
function readTokens(body, stringIndex) {
  const tokens = [];
  const bars = [];
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '|') {
      bars.push(i);
      continue;
    }
    if (!/[0-9]/.test(ch)) continue;
    let text = ch;
    // Two-digit frets (10–24).
    if (/[0-9]/.test(body[i + 1] || '') && Number(ch + body[i + 1]) <= MAX_FRET) {
      text += body[i + 1];
    }
    const prev = body[i - 1] || '';
    tokens.push({
      pos: i,
      len: text.length,
      stringIndex,
      fret: Number(text),
      technique: /[hpbr/\\s~]/i.test(prev) ? prev.toLowerCase() : null,
    });
    i += text.length - 1;
  }
  return { tokens, bars };
}

function parseSystem(lines) {
  const labels = lines.map((l) => l.label);
  const tuning = tuningFromLabels(labels);
  const width = Math.max(...lines.map((l) => l.body.length));
  const allTokens = [];
  const barCounts = new Map();

  lines.forEach((line, stringIndex) => {
    const { tokens, bars } = readTokens(line.body.padEnd(width, '-'), stringIndex);
    allTokens.push(...tokens);
    bars.forEach((b) => barCounts.set(b, (barCounts.get(b) || 0) + 1));
  });

  // A bar line must run through (almost) every string.
  const barPositions = [...barCounts.entries()].filter(([, n]) => n >= 4).map(([pos]) => pos);

  allTokens.sort((a, b) => a.pos - b.pos || a.stringIndex - b.stringIndex);

  // Group tokens that overlap in columns into one event (chords).
  const columns = [];
  for (const token of allTokens) {
    const last = columns[columns.length - 1];
    if (last && token.pos <= last.end && !last.strings.has(token.stringIndex)) {
      last.tokens.push(token);
      last.end = Math.max(last.end, token.pos + token.len - 1);
      last.strings.add(token.stringIndex);
    } else {
      columns.push({ pos: token.pos, end: token.pos + token.len - 1, tokens: [token], strings: new Set([token.stringIndex]) });
    }
  }

  const items = [
    ...columns.map((c) => ({
      pos: c.pos,
      event: {
        type: 'notes',
        technique: c.tokens.find((t) => t.technique)?.technique || null,
        notes: c.tokens
          .map((t) => ({ stringIndex: t.stringIndex, fret: t.fret, midi: tuning[t.stringIndex] + t.fret }))
          .sort((a, b) => a.stringIndex - b.stringIndex),
      },
    })),
    ...barPositions.map((pos) => ({ pos, event: { type: 'bar' } })),
  ].sort((a, b) => a.pos - b.pos);

  // Drop leading/trailing/duplicate bar lines.
  const events = [];
  for (const { event } of items) {
    if (event.type === 'bar' && (events.length === 0 || events[events.length - 1].type === 'bar')) continue;
    events.push(event);
  }
  while (events.length && events[events.length - 1].type === 'bar') events.pop();
  return { events, tuning };
}

export function parseTab(text) {
  const rawLines = text.replace(/\r/g, '').split('\n');
  const systems = [];
  let run = [];

  const flush = () => {
    // Take complete groups of six consecutive tab lines.
    for (let i = 0; i + 6 <= run.length; i += 6) systems.push(run.slice(i, i + 6));
    run = [];
  };

  for (const raw of rawLines) {
    const line = splitLine(raw);
    if (line) run.push(line);
    else flush();
  }
  flush();

  if (systems.length === 0) {
    return { events: [], tuning: STANDARD_TUNING, systems: 0, error: 'No tab found.' };
  }

  const parsed = systems.map(parseSystem);
  const events = [];
  parsed.forEach((p, i) => {
    if (i > 0 && events.length && p.events.length) events.push({ type: 'bar' });
    events.push(...p.events);
  });
  const noteCount = events.filter((e) => e.type === 'notes').length;

  return {
    events,
    tuning: parsed[0].tuning,
    systems: systems.length,
    error: noteCount === 0 ? 'The tab has no fret numbers.' : null,
  };
}

/** Human-readable tuning, low to high (e.g. "D A D G B E"). */
export function tuningName(tuning) {
  return [...tuning]
    .reverse()
    .map((m) => NOTES[m % 12])
    .join(' ');
}
