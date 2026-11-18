/**
 * "Wait mode" score following for a parsed tab.
 *
 * The cursor waits on the current column until the player sounds one of its
 * notes. Wrong notes are counted against the current column. If the player
 * plays a note from one of the next columns instead, the columns in between are
 * marked skipped, so a missed note does not stall the cursor.
 */

const LOOKAHEAD = 2;

export const isNoteEvent = (e) => e?.type === 'notes';

/** Index of the first note event at or after `from`, or -1 past `end`. */
export function nextNoteIndex(events, from, end = events.length - 1) {
  for (let i = Math.max(0, from); i <= end; i++) if (isNoteEvent(events[i])) return i;
  return -1;
}

export function fullRange(events) {
  let end = events.length - 1;
  while (end >= 0 && !isNoteEvent(events[end])) end--;
  return { start: nextNoteIndex(events, 0), end };
}

export function startFollowing(events, range = fullRange(events), laps = 0) {
  return {
    range,
    cursor: nextNoteIndex(events, range.start, range.end),
    results: {}, // event index -> 'correct' | 'corrected' | 'skipped'
    mistakes: 0,
    hadMistake: false,
    lastWrong: null, // { midi, at } for UI feedback
    done: false,
    laps,
    startedAt: null,
    finishedAt: null,
  };
}

export function matches(event, midi, ignoreOctave) {
  return event.notes.some((n) => n.midi === midi || (ignoreOctave && n.midi % 12 === midi % 12));
}

function advance(state, events, fromIndex, now) {
  const next = nextNoteIndex(events, fromIndex + 1, state.range.end);
  if (next === -1) return { ...state, cursor: -1, done: true, finishedAt: now };
  return { ...state, cursor: next };
}

/** Feed one played note; returns the new state (or the same state if nothing changed). */
export function followNote(state, events, midi, { ignoreOctave = false, now = Date.now() } = {}) {
  if (state.done || state.cursor < 0) return state;
  const started = state.startedAt ?? now;
  const current = events[state.cursor];

  if (matches(current, midi, ignoreOctave)) {
    const results = { ...state.results, [state.cursor]: state.hadMistake ? 'corrected' : 'correct' };
    return advance({ ...state, results, hadMistake: false, lastWrong: null, startedAt: started }, events, state.cursor, now);
  }

  // Did the player jump ahead (missed a note)?
  let probe = state.cursor;
  const skipped = [state.cursor];
  for (let k = 0; k < LOOKAHEAD; k++) {
    probe = nextNoteIndex(events, probe + 1, state.range.end);
    if (probe === -1) break;
    if (matches(events[probe], midi, ignoreOctave)) {
      const results = { ...state.results };
      skipped.forEach((i) => (results[i] = 'skipped'));
      results[probe] = 'correct';
      return advance({ ...state, results, hadMistake: false, lastWrong: null, startedAt: started }, events, probe, now);
    }
    skipped.push(probe);
  }

  return { ...state, mistakes: state.mistakes + 1, hadMistake: true, lastWrong: { midi, at: now }, startedAt: started };
}

/** Summary numbers for a finished (or in-progress) run. */
export function summarize(state, events) {
  const { start, end } = state.range;
  let total = 0;
  for (let i = start; i <= end; i++) if (isNoteEvent(events[i])) total++;
  const values = Object.values(state.results);
  const correct = values.filter((r) => r === 'correct').length;
  return {
    total,
    played: values.length,
    correct,
    accuracy: values.length ? Math.round((correct / total) * 100) : null,
    seconds: state.startedAt && state.finishedAt ? Math.round((state.finishedAt - state.startedAt) / 1000) : null,
  };
}
