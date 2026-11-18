import styles from './FretboardLegend.module.css';

/** Legend for the CAGED fretboard highlights. */
const FretboardLegend = ({ showPentatonic = true, showChord = true, showResults = false }) => (
  <ul className={styles.legend}>
    <li>
      <span className={`${styles.swatch} ${styles.root}`} /> Root
    </li>
    {showPentatonic && (
      <li>
        <span className={`${styles.swatch} ${styles.pentatonic}`} /> Pentatonic
      </li>
    )}
    {showChord && (
      <li>
        <span className={`${styles.swatch} ${styles.chord}`} /> Chord tone
      </li>
    )}
    {showResults && (
      <>
        <li>
          <span className={`${styles.swatch} ${styles.correct}`} /> Played
        </li>
        <li>
          <span className={`${styles.swatch} ${styles.incorrect}`} /> Wrong note
        </li>
      </>
    )}
  </ul>
);

export default FretboardLegend;
