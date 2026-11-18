import styles from './ChipGroup.module.css';

/**
 * Row of toggle buttons.
 * - multiple: `value` is an array and each chip toggles membership.
 * - single: `value` is the selected option value.
 */
const ChipGroup = ({ label, options, value, onChange, multiple = false, disabled = false, actions = null }) => {
  const isSelected = (v) => (multiple ? value.includes(v) : value === v);
  const toggle = (v) => {
    if (!multiple) return onChange(v);
    onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  };

  return (
    <div className={`${styles.group} ${disabled ? styles.disabled : ''}`} role="group" aria-label={label}>
      {(label || actions) && (
        <div className={styles.header}>
          {label && <span className={styles.label}>{label}</span>}
          {actions}
        </div>
      )}
      <div className={styles.chips} role={multiple ? undefined : 'radiogroup'} aria-label={label}>
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`${styles.chip} ${isSelected(opt.value) ? styles.selected : ''}`}
            aria-pressed={multiple ? isSelected(opt.value) : undefined}
            role={multiple ? undefined : 'radio'}
            aria-checked={multiple ? undefined : isSelected(opt.value)}
            onClick={() => toggle(opt.value)}
            disabled={disabled}
            title={opt.title}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
};

export default ChipGroup;
