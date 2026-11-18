import styles from './Toggle.module.css';

/** Accessible on/off switch with an optional text label. */
const Toggle = ({ id, checked, onChange, label, className = '' }) => (
  <label htmlFor={id} className={`${styles.toggle} ${className}`.trim()}>
    <input
      type="checkbox"
      role="switch"
      id={id}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      aria-label={label ? undefined : id}
    />
    <span className={styles.track} aria-hidden="true" />
    {label && <span className={styles.text}>{label}</span>}
  </label>
);

export default Toggle;
