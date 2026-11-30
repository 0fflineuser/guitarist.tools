import { usePractice } from '../../state/store';
import styles from './RigBuilder.module.css';

interface RigPresetPickerProps {
  onOpenEditor: () => void;
  editorButtonLabel?: string;
  buttonClassName?: string;
}

/**
 * Compact universal sound-preset switcher for Tab Builder, Tab Player, and Workout Sessions.
 * Lets guitarists pick any saved or factory Rig Preset in one click, or open the visual Rig editor.
 */
export function RigPresetPicker({
  onOpenEditor,
  editorButtonLabel = 'Rig',
  buttonClassName,
}: RigPresetPickerProps) {
  const { data, selectRigPreset } = usePractice();
  const activeValue = data.savedRigs.some((r) => r.id === data.activeRigId)
    ? (data.activeRigId ?? '')
    : '';

  return (
    <div className={styles.rigPickerWrap}>
      <select
        className={styles.rigPickerSelect}
        value={activeValue}
        aria-label="Select saved guitar rig preset"
        title="Switch active guitar rig preset"
        onChange={(e) => {
          if (e.target.value) selectRigPreset(e.target.value);
        }}
      >
        {!activeValue && <option value="">Custom Rig</option>}
        {data.savedRigs.map((rig) => (
          <option key={rig.id} value={rig.id}>
            {rig.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        className={buttonClassName}
        onClick={onOpenEditor}
        title="Configure visual Stompbox & NAM Amp Rig"
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          settings_input_component
        </span>
        <span>{editorButtonLabel}</span>
      </button>
    </div>
  );
}
