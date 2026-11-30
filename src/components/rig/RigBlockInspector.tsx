import type { CSSProperties } from 'react';
import {
  getPedalCatalogItem,
  movePedalInSlot,
  removePedalFromBoard,
  togglePedalBypass,
  togglePedalPosition,
  updatePedalParam,
  type GuitarPickupId,
  type PedalboardConfig,
} from '../../domain/pedalboard';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import { NamAmpPanel } from '../tabs/NamAmpPanel';
import { CAB_IR_VISUAL, getNamAmpVisual, STOMPBOX_VISUALS, valueToKnobDegrees } from './pedalVisuals';
import styles from './RigBuilder.module.css';

export type SelectedRigBlock =
  | { kind: 'pedal'; id: string }
  | { kind: 'nam-amp' }
  | { kind: 'cab-ir' };

interface RigBlockInspectorProps {
  board: PedalboardConfig;
  selectedBlock: SelectedRigBlock;
  namStatus: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  onChangeBoard: (next: PedalboardConfig) => void;
  onAfterDeletePedal: () => void;
}

/**
 * Contextual parameter inspector for whichever stompbox, NAM Amp Head, or Cabinet IR block
 * is currently selected on the studio pedalboard.
 */
export function RigBlockInspector({
  board,
  selectedBlock,
  namStatus,
  onChangeBoard,
  onAfterDeletePedal,
}: RigBlockInspectorProps) {
  if (selectedBlock.kind === 'nam-amp' || selectedBlock.kind === 'cab-ir') {
    const isAmp = selectedBlock.kind === 'nam-amp';
    const visual = isAmp ? getNamAmpVisual(board.nam.activeProfileId) : CAB_IR_VISUAL;
    return (
      <Card className={styles.inspectorCard}>
        <div className={styles.inspectorHeader}>
          <div className={styles.inspectorTitleWrap}>
            <span
              className={styles.inspectorSwatch}
              style={{ background: visual.bodyHighlight }}
              aria-hidden="true"
            />
            <div>
              <h3 className={styles.inspectorTitle}>
                {isAmp
                  ? `${visual.brand} ${visual.title} — Neural Amp Modeler`
                  : 'Speaker Cabinet Impulse Response (IR)'}
              </h3>
              <p className={styles.inspectorDesc}>
                {isAmp
                  ? 'Select a bundled TONE3000 .nam amp capture, import custom .nam files, and shape input gain, gate, EQ, and pickup voicing.'
                  : 'Pair your NAM amp with a bundled .wav speaker cabinet IR or import your own impulse response.'}
              </p>
            </div>
          </div>

          <SegmentedControl<GuitarPickupId>
            ariaLabel="Guitar pickup voicing"
            value={board.pickup}
            onChange={(pickup) => onChangeBoard({ ...board, pickup })}
            options={[
              { value: 'humbucker-bridge', label: 'Bridge HB' },
              { value: 'humbucker-neck', label: 'Neck HB' },
              { value: 'single-coil', label: 'Single Coil' },
            ]}
          />
        </div>

        <NamAmpPanel
          board={board}
          engineStatus={namStatus}
          onChangeBoard={onChangeBoard}
        />
      </Card>
    );
  }

  const pedal = board.pedals.find((p) => p.id === selectedBlock.id);
  if (!pedal) return null;

  const catalog = getPedalCatalogItem(pedal.type);
  const visual = STOMPBOX_VISUALS[pedal.type];
  const sameSlot = board.pedals.filter((p) => p.position === pedal.position);
  const slotIdx = sameSlot.findIndex((p) => p.id === pedal.id);

  return (
    <Card className={styles.inspectorCard}>
      <div className={styles.inspectorHeader}>
        <div className={styles.inspectorTitleWrap}>
          <span
            className={styles.inspectorSwatch}
            style={{ background: visual.bodyBg }}
            aria-hidden="true"
          />
          <div>
            <h3 className={styles.inspectorTitle}>
              {visual.brand} {visual.title} ({visual.modelCode})
            </h3>
            <p className={styles.inspectorDesc}>{catalog.description}</p>
          </div>
        </div>

        <div className={styles.inspectorActions}>
          <Button
            variant={pedal.enabled ? 'primary' : 'secondary'}
            size="sm"
            icon="power_settings_new"
            onClick={() => onChangeBoard(togglePedalBypass(board, pedal.id))}
          >
            {pedal.enabled ? 'Engaged' : 'Bypassed'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon="swap_horiz"
            onClick={() => onChangeBoard(togglePedalPosition(board, pedal.id))}
            title="Move block between Front of Amp (Pre) and FX Loop (Post)"
          >
            {pedal.position === 'pre' ? 'Pre-Amp → FX Loop' : 'FX Loop → Pre-Amp'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon="arrow_back"
            disabled={slotIdx <= 0}
            aria-label="Move block earlier in signal chain"
            onClick={() => onChangeBoard(movePedalInSlot(board, pedal.id, -1))}
          />
          <Button
            variant="ghost"
            size="sm"
            icon="arrow_forward"
            disabled={slotIdx >= sameSlot.length - 1}
            aria-label="Move block later in signal chain"
            onClick={() => onChangeBoard(movePedalInSlot(board, pedal.id, 1))}
          />
          <Button
            variant="danger"
            size="sm"
            icon="delete"
            onClick={() => {
              onChangeBoard(removePedalFromBoard(board, pedal.id));
              onAfterDeletePedal();
            }}
          >
            Delete Block
          </Button>
        </div>
      </div>

      <div className={styles.knobInspectorGrid}>
        {catalog.knobs.map((knob) => {
          const val = pedal.params[knob.key] ?? knob.defaultValue;
          const deg = valueToKnobDegrees(val, knob.min, knob.max);
          const rangeId = `rig-knob-${pedal.id}-${knob.key}`;
          const sliderVars = {
            '--attr-min': knob.min,
            '--attr-max': knob.max,
            '--control-value': val,
            '--slider-fill-color': visual.bodyBg === '#eef1f5' || visual.bodyBg === '#e5dfd0'
              ? 'var(--accent-primary)'
              : visual.bodyBg,
          } as CSSProperties;

          return (
            <div key={knob.key} className={styles.knobControlBox}>
              <div className={styles.largeKnob} aria-hidden="true">
                <span
                  className={styles.largeKnobCap}
                  style={{ '--knob-deg': `${deg}deg` } as CSSProperties}
                />
              </div>
              <div className={styles.knobSliderCol}>
                <label htmlFor={rangeId} className={styles.knobSliderMeta}>
                  <span>{knob.label}</span>
                  <span className="mono-tabular">
                    {val}
                    {knob.unit ?? ''}
                  </span>
                </label>
                <input
                  id={rangeId}
                  type="range"
                  className={styles.knobRange}
                  style={sliderVars}
                  min={knob.min}
                  max={knob.max}
                  step={knob.step}
                  value={val}
                  aria-valuetext={`${val}${knob.unit ?? ''}`}
                  onChange={(e) =>
                    onChangeBoard(updatePedalParam(board, pedal.id, knob.key, Number(e.target.value)))
                  }
                />
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
