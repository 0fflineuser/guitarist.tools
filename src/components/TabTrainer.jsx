import { useEffect, useMemo, useRef, useState } from 'react';
import { NOTES } from '../utils/musicLogic';
import { parseTab, tuningName } from '../utils/tabParser';
import { TAB_EXAMPLES } from '../utils/tabExamples';
import { followNote, fullRange, isNoteEvent, startFollowing, summarize } from '../utils/tabFollower';
import { usePersistentState } from '../utils/storage';
import { useIsGuitarConnected, useNoteEvents } from '../audio/hooks';
import { playSuccessChime } from '../audio/cues';
import Fretboard from './Fretboard';
import Button from './shared/Button';
import Toggle from './shared/Toggle';
import { ConnectNotice } from './trainer/TrainerParts';
import styles from './TabTrainer.module.css';

const STRING_LABELS = ['e', 'B', 'G', 'D', 'A', 'E'];
const STRING_ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th'];
const COLUMN_WIDTH = 34;
const BAR_WIDTH = 12;
const LOOP_RESTART_MS = 1200;

const midiName = (midi) => `${NOTES[midi % 12]}${Math.floor(midi / 12) - 1}`;

function describeEvent(event) {
  if (!event) return null;
  if (event.notes.length > 1) {
    return { title: event.notes.map((n) => NOTES[n.midi % 12]).join(' · '), detail: 'Chord: any of its notes counts' };
  }
  const n = event.notes[0];
  const technique = { h: ' · hammer-on', p: ' · pull-off', b: ' · bend', '/': ' · slide up', '\\': ' · slide down' }[
    event.technique
  ];
  return {
    title: midiName(n.midi),
    detail: `${STRING_ORDINALS[n.stringIndex]} string, ${n.fret === 0 ? 'open' : `fret ${n.fret}`}${technique || ''}`,
  };
}

/** Splits events into rows that fit the available width. */
function useRows(events) {
  const ref = useRef(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const rows = [];
  let row = [];
  let used = 0;
  const available = Math.max(200, width - 40);
  events.forEach((event, index) => {
    const w = isNoteEvent(event) ? COLUMN_WIDTH : BAR_WIDTH;
    if (used + w > available && row.length) {
      rows.push(row);
      row = [];
      used = 0;
    }
    if (!(event.type === 'bar' && row.length === 0)) {
      row.push(index);
      used += w;
    }
  });
  if (row.length) rows.push(row);
  return { ref, rows };
}

const TabPlayer = ({ parsed, onEdit }) => {
  const { events, tuning } = parsed;
  const isConnected = useIsGuitarConnected();
  const [ignoreOctave, setIgnoreOctave] = usePersistentState('gt_tabs_ignore_octave', false);
  const [loop, setLoop] = usePersistentState('gt_tabs_loop', true);
  const [state, setState] = useState(() => startFollowing(events));
  const [selecting, setSelecting] = useState(null); // null | 'start' | { start }
  const { ref, rows } = useRows(events);
  const [wrongMidi, setWrongMidi] = useState(null);
  const wrongTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(wrongTimerRef.current), []);

  const isSection = state.range.start !== fullRange(events).start || state.range.end !== fullRange(events).end;

  useNoteEvents(({ midiNote }) => {
    const next = followNote(state, events, midiNote, { ignoreOctave });
    if (next === state) return;
    setState(next);
    // Briefly show which wrong note was heard.
    clearTimeout(wrongTimerRef.current);
    if (next.mistakes > state.mistakes) {
      setWrongMidi(midiNote);
      wrongTimerRef.current = setTimeout(() => setWrongMidi(null), 1500);
    } else {
      setWrongMidi(null);
    }
  }, isConnected && !selecting);

  // Celebrate completion; restart automatically when looping.
  useEffect(() => {
    if (!state.done) return undefined;
    playSuccessChime();
    if (!loop) return undefined;
    const timer = setTimeout(() => setState((s) => startFollowing(events, s.range, s.laps + 1)), LOOP_RESTART_MS);
    return () => clearTimeout(timer);
  }, [state.done, loop, events]);

  // Keep the cursor visible.
  useEffect(() => {
    ref.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [state.cursor, ref]);

  const restart = () => setState((s) => startFollowing(events, s.range));

  const onColumnClick = (index) => {
    if (selecting === 'start') {
      setSelecting({ start: index });
      return;
    }
    if (selecting && typeof selecting === 'object') {
      const start = Math.min(selecting.start, index);
      const end = Math.max(selecting.start, index);
      setSelecting(null);
      setState(startFollowing(events, { start, end }));
      return;
    }
    // Jump: practise from here within the current section.
    setState((s) => {
      const range = index < s.range.start || index > s.range.end ? fullRange(events) : s.range;
      return { ...startFollowing(events, range, s.laps), cursor: index, results: s.results };
    });
  };

  const clearSection = () => setState(startFollowing(events));

  const current = state.cursor >= 0 ? events[state.cursor] : null;
  const prompt = describeEvent(current);
  const summary = summarize(state, events);
  const showWrong = wrongMidi !== null;

  // Upcoming note (for the fretboard preview).
  let upcoming = null;
  for (let i = state.cursor + 1; state.cursor >= 0 && i <= state.range.end; i++) {
    if (isNoteEvent(events[i])) {
      upcoming = events[i];
      break;
    }
  }
  const maxFret = Math.max(...events.filter(isNoteEvent).flatMap((e) => e.notes.map((n) => n.fret)));
  const numFrets = Math.min(22, Math.max(12, maxFret + 2));
  const getNote = (stringIndex, fret) => {
    const hit = (e) => e?.notes.some((n) => n.stringIndex === stringIndex && n.fret === fret);
    if (hit(current)) return { label: fret, variant: 'root', title: 'Play this now' };
    if (hit(upcoming)) return { label: fret, variant: 'scale', title: 'Next note' };
    return null;
  };

  const selectionStart = selecting && typeof selecting === 'object' ? selecting.start : null;

  return (
    <>
      <section className={`glass-panel ${styles.panel}`} aria-label="Tab player">
        <div className={styles.playerHeader}>
          <div className={styles.prompt} aria-live="polite">
            {state.done ? (
              <>
                <span className="eyebrow">{isSection ? 'Section complete' : 'Tab complete'}</span>
                <span className={styles.promptTitle}>
                  {summary.accuracy}% clean{summary.seconds !== null ? ` · ${summary.seconds}s` : ''}
                </span>
                <span className={styles.promptDetail}>
                  {loop ? 'Starting again…' : 'Press Restart to go again.'}
                </span>
              </>
            ) : selecting ? (
              <>
                <span className="eyebrow">Select a section</span>
                <span className={styles.promptTitle}>{selecting === 'start' ? 'Click the first note' : 'Click the last note'}</span>
                <span className={styles.promptDetail}>Practise just a few bars, on a loop if you like.</span>
              </>
            ) : (
              <>
                <span className="eyebrow">Play</span>
                <span className={styles.promptTitle}>{prompt?.title}</span>
                <span className={styles.promptDetail}>{prompt?.detail}</span>
              </>
            )}
            {showWrong && !state.done && (
              <span key={state.mistakes} className={styles.wrong}>
                Heard {midiName(wrongMidi)}
              </span>
            )}
          </div>

          <div className={styles.stats}>
            <div>
              <span className="eyebrow">Progress</span>
              <span className={styles.statValue}>
                {summary.played}/{summary.total}
              </span>
            </div>
            <div>
              <span className="eyebrow">Mistakes</span>
              <span className={styles.statValue}>{state.mistakes}</span>
            </div>
            <div>
              <span className="eyebrow">Clean</span>
              <span className={styles.statValue}>{summary.played ? `${Math.round((summary.correct / summary.played) * 100)}%` : '–'}</span>
            </div>
            {state.laps > 0 && (
              <div>
                <span className="eyebrow">Laps</span>
                <span className={styles.statValue}>{state.laps}</span>
              </div>
            )}
          </div>
        </div>

        <div className={styles.toolbar}>
          <Button variant="secondary" onClick={restart}>
            Restart
          </Button>
          {isSection ? (
            <Button variant="secondary" onClick={clearSection}>
              Whole tab
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => setSelecting(selecting ? null : 'start')}>
              {selecting ? 'Cancel' : 'Select section'}
            </Button>
          )}
          <Toggle id="tabs-loop" checked={loop} onChange={setLoop} label="Loop" />
          <Toggle id="tabs-octave" checked={ignoreOctave} onChange={setIgnoreOctave} label="Any octave" />
          <span className={styles.spacer} />
          <span className={styles.tuning}>Tuning: {tuningName(tuning)}</span>
          <Button variant="secondary" onClick={onEdit}>
            Edit tab
          </Button>
        </div>

        {!isConnected && (
          <ConnectNotice>
            Connect your guitar from the tools button. The cursor moves when you play the highlighted note.
          </ConnectNotice>
        )}

        <div ref={ref} className={`${styles.staff} ${selecting ? styles.selecting : ''}`}>
          {rows.map((row, r) => (
            <div key={r} className={styles.staffRow}>
              <div className={styles.labels} aria-hidden="true">
                {STRING_LABELS.map((l) => (
                  <span key={l}>{l}</span>
                ))}
              </div>
              {row.map((index) => {
                const event = events[index];
                if (event.type === 'bar') return <div key={index} className={styles.bar} />;
                const result = state.results[index];
                const inRange = index >= state.range.start && index <= state.range.end;
                const isCurrent = index === state.cursor;
                return (
                  <button
                    key={index}
                    type="button"
                    className={[
                      styles.column,
                      result && styles[result],
                      isCurrent && styles.current,
                      isCurrent && showWrong && styles.currentWrong,
                      !inRange && styles.outOfRange,
                      selectionStart === index && styles.selectionStart,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    data-current={isCurrent}
                    onClick={() => onColumnClick(index)}
                    aria-label={`${describeEvent(event).title}${result ? `, ${result}` : ''}`}
                  >
                    {STRING_LABELS.map((_, s) => {
                      const note = event.notes.find((n) => n.stringIndex === s);
                      return (
                        <span key={s} className={styles.cell}>
                          {note && <span className={styles.fret}>{note.fret}</span>}
                        </span>
                      );
                    })}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <ul className={styles.legend}>
          <li>
            <span className={`${styles.swatch} ${styles.swatchCurrent}`} /> Now
          </li>
          <li>
            <span className={`${styles.swatch} ${styles.swatchCorrect}`} /> Clean
          </li>
          <li>
            <span className={`${styles.swatch} ${styles.swatchCorrected}`} /> After a wrong note
          </li>
          <li>
            <span className={`${styles.swatch} ${styles.swatchSkipped}`} /> Skipped
          </li>
          <li className={styles.legendHint}>Click a note to start from there.</li>
        </ul>
      </section>

      <section className={`glass-panel ${styles.panel}`} aria-label="Where to play">
        <div className={styles.fretboardHeader}>
          <h3>Where to play</h3>
          <ul className={styles.legend}>
            <li>
              <span className={`${styles.swatch} ${styles.swatchNow}`} /> Now
            </li>
            <li>
              <span className={`${styles.swatch} ${styles.swatchNext}`} /> Next
            </li>
          </ul>
        </div>
        <Fretboard numFrets={numFrets} getNote={getNote} ariaLabel="Current and next note positions" />
      </section>
    </>
  );
};

const TabEditor = ({ text, setText, parsed, onDone }) => {
  const noteCount = parsed.events.filter(isNoteEvent).length;
  return (
    <section className={`glass-panel ${styles.panel}`} aria-label="Tab editor">
      <div className={styles.editorHeader}>
        <div>
          <h3>Paste a tab</h3>
          <p className={styles.muted}>
            Plain-text tab with six lines per system (high e on top). String names and bar lines are optional.
          </p>
        </div>
        <label className={styles.exampleSelect}>
          <span className="eyebrow">Load example</span>
          <select
            value=""
            onChange={(e) => {
              const example = TAB_EXAMPLES.find((x) => x.id === e.target.value);
              if (example) setText(example.text);
            }}
          >
            <option value="" disabled>
              Choose…
            </option>
            {TAB_EXAMPLES.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>
        </label>
      </div>

      <textarea
        className={styles.textarea}
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        rows={12}
        aria-label="Tab text"
        placeholder={'e|-----0-----|\nB|---1---1---|\nG|-0-------0-|\nD|-----------|\nA|-3---------|\nE|-----------|'}
      />

      <div className={styles.editorFooter}>
        {parsed.error ? (
          <p className={styles.parseError} role="alert">
            {parsed.error} Each system needs six lines like <code>e|--0--3--|</code>.
          </p>
        ) : (
          <p className={styles.parseOk}>
            Found {noteCount} notes in {parsed.systems} {parsed.systems === 1 ? 'system' : 'systems'} · tuning{' '}
            {tuningName(parsed.tuning)}. Text tab has no rhythm, so only the order of notes is checked.
          </p>
        )}
        <Button onClick={onDone} disabled={!!parsed.error}>
          Practise this tab
        </Button>
      </div>
    </section>
  );
};

const TabTrainer = () => {
  const [text, setText] = usePersistentState('gt_tabs_text', TAB_EXAMPLES[0].text);
  const parsed = useMemo(() => parseTab(text), [text]);
  const [editing, setEditing] = useState(() => !!parsed.error);

  return (
    <div className={styles.tabTrainer}>
      {editing || parsed.error ? (
        <TabEditor text={text} setText={setText} parsed={parsed} onDone={() => setEditing(false)} />
      ) : (
        // Remount the player (fresh progress) whenever the tab changes.
        <TabPlayer key={text} parsed={parsed} onEdit={() => setEditing(true)} />
      )}
    </div>
  );
};

export default TabTrainer;
