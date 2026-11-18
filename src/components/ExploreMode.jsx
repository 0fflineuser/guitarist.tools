import Fretboard from './Fretboard';
import { NOTES, SHAPES } from '../utils/musicLogic';
import { cagedNoteGetter } from '../utils/caged';
import { usePersistentState } from '../utils/storage';
import FretboardLegend from './FretboardLegend';
import Toggle from './shared/Toggle';
import Select from './shared/Select';
import styles from './ExploreMode.module.css';

const ExploreMode = () => {
  const [keyIndex, setKeyIndex] = usePersistentState('gt_explore_key', 0);
  const [isMinor, setIsMinor] = usePersistentState('gt_explore_minor', false);
  const [shape, setShape] = usePersistentState('gt_explore_shape', 'C');
  const [labelMode, setLabelMode] = usePersistentState('gt_label_mode', 'notes');
  const [showPentatonic, setShowPentatonic] = usePersistentState('gt_show_pentatonic', true);
  const [showChord, setShowChord] = usePersistentState('gt_show_chord', false);

  const shapeIndex = SHAPES.indexOf(shape);
  const stepShape = (delta) => setShape(SHAPES[(shapeIndex + delta + SHAPES.length) % SHAPES.length]);
  const title = `${NOTES[keyIndex]} ${isMinor ? 'Minor' : 'Major'} · ${shape} Shape`;

  return (
    <div className={styles.exploreMode}>
      <div className={`${styles.controls} glass-panel`}>
        <Select label="Key" value={keyIndex} onChange={(e) => setKeyIndex(parseInt(e.target.value, 10))}>
          {NOTES.map((n, i) => (
            <option key={n} value={i}>
              {n}
            </option>
          ))}
        </Select>

        <Select label="Scale" value={isMinor ? 'minor' : 'major'} onChange={(e) => setIsMinor(e.target.value === 'minor')}>
          <option value="major">Major</option>
          <option value="minor">Minor</option>
        </Select>

        <Select label="CAGED Shape" value={shape} onChange={(e) => setShape(e.target.value)}>
          {SHAPES.map((s) => (
            <option key={s} value={s}>
              {s} Shape
            </option>
          ))}
        </Select>

        <Select label="Labels" value={labelMode} onChange={(e) => setLabelMode(e.target.value)}>
          <option value="notes">Note names</option>
          <option value="intervals">Intervals</option>
        </Select>

        <div className={styles.toggles}>
          <Toggle id="pentatonic-toggle" checked={showPentatonic} onChange={setShowPentatonic} label="Highlight pentatonic" />
          <Toggle id="chord-toggle" checked={showChord} onChange={setShowChord} label="Highlight chord" />
        </div>
      </div>

      <div className={`${styles.fretboardWrapper} glass-panel`}>
        <div className={styles.shapeInfo}>
          <div className={styles.shapeTitle}>
            <button className={styles.stepBtn} onClick={() => stepShape(-1)} aria-label="Previous shape" title="Previous shape">
              <span className="material-symbols-outlined">chevron_left</span>
            </button>
            <h2>{title}</h2>
            <button className={styles.stepBtn} onClick={() => stepShape(1)} aria-label="Next shape" title="Next shape">
              <span className="material-symbols-outlined">chevron_right</span>
            </button>
          </div>
          <FretboardLegend showPentatonic={showPentatonic} showChord={showChord} />
        </div>
        <Fretboard
          ariaLabel={`${title} on the fretboard`}
          getNote={cagedNoteGetter({ keyIndex, isMinor, shape, labelMode, showPentatonic, showChord })}
        />
      </div>
    </div>
  );
};

export default ExploreMode;
