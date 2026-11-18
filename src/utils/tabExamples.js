// Practice material that is either public domain or original to this app.

const STRING_NAMES = ['e', 'B', 'G', 'D', 'A', 'E'];
const S = { e: 0, B: 1, G: 2, D: 3, A: 4, E: 5 };

/**
 * Builds aligned text tab from a list of events. Each event is
 * `'|'` (bar line), `[string, fret, technique?]` or an array of those (chord),
 * where `string` is one of e B G D A E.
 */
function buildTab(title, events) {
  const lines = STRING_NAMES.map((name) => `${name}|-`);
  for (const event of events) {
    if (event === '|') {
      lines.forEach((_, i) => (lines[i] += '|-'));
      continue;
    }
    const notes = Array.isArray(event[0]) ? event : [event];
    lines.forEach((_, i) => {
      const note = notes.find(([s]) => S[s] === i);
      const cell = note ? `${note[2] || '-'}${note[1]}` : '-';
      lines[i] += cell.padEnd(3, '-');
    });
  }
  return `${title}\n\n${lines.map((l) => `${l}|`).join('\n')}`;
}

const odePhrase = (ending) => [
  ['e', 0], ['e', 0], ['e', 1], ['e', 3], '|',
  ['e', 3], ['e', 1], ['e', 0], ['B', 3], '|',
  ['B', 1], ['B', 1], ['B', 3], ['e', 0], '|',
  ...ending,
];

const pentatonicUp = [
  ['E', 5], ['E', 8], ['A', 5], ['A', 7], ['D', 5], ['D', 7],
  ['G', 5], ['G', 7], ['B', 5], ['B', 8], ['e', 5], ['e', 8],
];

export const TAB_EXAMPLES = [
  {
    id: 'ode-to-joy',
    title: 'Ode to Joy (Beethoven)',
    text: buildTab('Ode to Joy (Beethoven) - melody in C', [
      ...odePhrase([['e', 0], ['B', 3], ['B', 3], '|']),
      ...odePhrase([['B', 3], ['B', 1], ['B', 1]]),
    ]),
  },
  {
    id: 'a-minor-pentatonic',
    title: 'A minor pentatonic, 5th position',
    text: buildTab('A minor pentatonic - up and back down', [
      ...pentatonicUp,
      '|',
      ...[...pentatonicUp].reverse(),
    ]),
  },
  {
    id: 'blues-lick',
    title: 'Blues lick in A (hammer-ons, pull-offs)',
    text: buildTab('Blues lick in A - pick only the first note of each slur', [
      ['G', 5], ['G', 7, 'h'], ['B', 5], ['B', 8], ['e', 5], ['e', 8], ['e', 5, 'p'], '|',
      ['B', 8], ['B', 5, 'p'], ['G', 7], ['G', 5, 'p'], ['D', 7], ['D', 5], ['A', 7], '|',
      ['A', 5], ['E', 8], ['E', 5],
    ]),
  },
  {
    id: 'open-chords',
    title: 'Open chords (C, Am, Em, G)',
    text: buildTab('Open chords - strum each once (any note of the chord counts)', [
      [['e', 0], ['B', 1], ['G', 0], ['D', 2], ['A', 3]],
      [['e', 0], ['B', 1], ['G', 2], ['D', 2], ['A', 0]],
      [['e', 0], ['B', 0], ['G', 0], ['D', 2], ['A', 2], ['E', 0]],
      [['e', 3], ['B', 0], ['G', 0], ['D', 0], ['A', 2], ['E', 3]],
    ]),
  },
];
