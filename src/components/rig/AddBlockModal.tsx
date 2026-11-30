import {
  PEDAL_CATALOG,
  type PedalCategory,
  type PedalSlotPosition,
  type PedalTypeId,
} from '../../domain/pedalboard';
import { ModalDialog } from '../ui/Primitives';
import { STOMPBOX_VISUALS } from './pedalVisuals';
import styles from './RigBuilder.module.css';

interface AddBlockModalProps {
  open: boolean;
  targetPosition: PedalSlotPosition;
  onSelectType: (type: PedalTypeId, position: PedalSlotPosition) => void;
  onClose: () => void;
}

const GROUPS: readonly { category: PedalCategory; label: string }[] = [
  { category: 'drive', label: 'Overdrive & Distortion' },
  { category: 'dynamics', label: 'Dynamics & Graphic EQ' },
  { category: 'modulation', label: 'Modulation, Delay & Reverb' },
];

export function AddBlockModal({
  open,
  targetPosition,
  onSelectType,
  onClose,
}: AddBlockModalProps) {
  return (
    <ModalDialog
      open={open}
      title={`Add Block to ${targetPosition === 'pre' ? 'Front of Amp (Pre)' : 'FX Loop (Post)'}`}
      onClose={onClose}
    >
      <div className={styles.catalogGroups}>
        {GROUPS.map((group) => (
          <div key={group.category}>
            <div className={styles.catalogGroupTitle}>{group.label}</div>
            <div className={styles.catalogGrid}>
              {PEDAL_CATALOG.filter((p) => p.category === group.category).map((item) => {
                const visual = STOMPBOX_VISUALS[item.type];
                return (
                  <button
                    key={item.type}
                    type="button"
                    className={styles.catalogItem}
                    onClick={() => {
                      onSelectType(item.type, targetPosition);
                      onClose();
                    }}
                  >
                    <span
                      className={styles.catalogChip}
                      style={{ background: visual.bodyBg }}
                      aria-hidden="true"
                    />
                    <span className={styles.catalogCopy}>
                      <strong>
                        {visual.title} ({visual.modelCode})
                      </strong>
                      <small>{item.description}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </ModalDialog>
  );
}
