import type { CSSProperties } from 'react';
import {
  addPedalToBoard,
  formatChainSummary,
  getPedalCatalogItem,
  movePedalInSlot,
  PEDAL_CATALOG,
  removePedalFromBoard,
  RIG_PRESETS,
  togglePedalBypass,
  togglePedalPosition,
  updatePedalParam,
  type GuitarPickupId,
  type PedalboardConfig,
  type PedalCategory,
  type PedalInstance,
} from '../../domain/pedalboard';
import { findBundledCabinetIr, findBundledNamProfile } from '../../domain/namBuiltins';
import { Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import { NamAmpPanel } from './NamAmpPanel';
import styles from './PedalboardModal.module.css';

interface PedalboardModalProps {
  open: boolean;
  board: PedalboardConfig;
  namStatus: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  onChange: (next: PedalboardConfig) => void;
  onAuditionClean: () => void;
  onAuditionRiff: () => void;
  onClose: () => void;
}

const PEDAL_GROUPS: readonly { category: PedalCategory; label: string }[] = [
  { category: 'drive', label: 'Overdrive & Distortion' },
  { category: 'dynamics', label: 'Dynamics & EQ' },
  { category: 'modulation', label: 'Modulation, Delay & Reverb' },
];

function PedalStompbox({
  pedal,
  indexInSlot,
  slotLength,
  board,
  onChange,
}: {
  pedal: PedalInstance;
  indexInSlot: number;
  slotLength: number;
  board: PedalboardConfig;
  onChange: (next: PedalboardConfig) => void;
}) {
  const spec = getPedalCatalogItem(pedal.type);
  const accentStyle = { '--pedal-accent': spec.accentHue } as CSSProperties;

  return (
    <div
      className={`${styles.pedalCard} ${pedal.enabled ? '' : styles.pedalBypassed}`}
      style={accentStyle}
    >
      <div className={styles.pedalTop}>
        <div className={styles.pedalTitleWrap}>
          <span className={styles.pedalName}>{spec.name}</span>
          <button
            type="button"
            className={styles.slotBadge}
            onClick={() => onChange(togglePedalPosition(board, pedal.id))}
            title="Click to move pedal between Front of Amp (Pre) and FX Loop (Post)"
          >
            {pedal.position === 'pre' ? 'Front of Amp ⇄' : 'FX Loop ⇄'}
          </button>
        </div>

        <div className={styles.pedalActions}>
          <button
            type="button"
            className={styles.iconBtn}
            disabled={indexInSlot === 0}
            onClick={() => onChange(movePedalInSlot(board, pedal.id, -1))}
            aria-label={`Move ${spec.name} earlier in chain`}
            title="Move earlier in chain"
          >
            ←
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            disabled={indexInSlot >= slotLength - 1}
            onClick={() => onChange(movePedalInSlot(board, pedal.id, 1))}
            aria-label={`Move ${spec.name} later in chain`}
            title="Move later in chain"
          >
            →
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => onChange(removePedalFromBoard(board, pedal.id))}
            aria-label={`Remove ${spec.name}`}
            title="Remove pedal"
          >
            ×
          </button>
        </div>
      </div>

      <div className={styles.knobList}>
        {spec.knobs.map((knob) => {
          const val = pedal.params[knob.key] ?? knob.defaultValue;
          return (
            <label key={knob.key} className={styles.knobRow}>
              <span className={styles.knobMeta}>
                <span>{knob.label}</span>
                <span className="mono-tabular">
                  {val}
                  {knob.unit ?? ''}
                </span>
              </span>
              <input
                type="range"
                min={knob.min}
                max={knob.max}
                step={knob.step}
                value={val}
                onChange={(e) => onChange(updatePedalParam(board, pedal.id, knob.key, Number(e.target.value)))}
              />
            </label>
          );
        })}
      </div>

      <button
        type="button"
        className={styles.footswitchBtn}
        aria-pressed={pedal.enabled}
        onClick={() => onChange(togglePedalBypass(board, pedal.id))}
      >
        <span className={`${styles.ledDot} ${pedal.enabled ? styles.ledOn : ''}`} aria-hidden="true" />
        <span>{pedal.enabled ? 'Engaged' : 'Bypassed'}</span>
      </button>
    </div>
  );
}

/** Interactive Guitar Pedalboard powered exclusively by Neural Amp Modeler (NAM WASM) + Speaker Cab IRs. */
export function PedalboardModal({
  open,
  board,
  namStatus,
  onChange,
  onAuditionClean,
  onAuditionRiff,
  onClose,
}: PedalboardModalProps) {
  const prePedals = board.pedals.filter((p) => p.position === 'pre');
  const postPedals = board.pedals.filter((p) => p.position === 'post');
  const bundledProfile = board.nam.activeProfileId
    ? findBundledNamProfile(board.nam.activeProfileId)
    : undefined;
  const bundledIr = board.nam.activeIrId ? findBundledCabinetIr(board.nam.activeIrId) : undefined;

  return (
    <ModalDialog
      open={open}
      size="xl"
      title="Guitar Pedalboard · Neural Amp Modeler (NAM)"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" icon="music_note" onClick={onAuditionClean}>
            Strum Clean Chord
          </Button>
          <Button variant="secondary" icon="bolt" onClick={onAuditionRiff}>
            Test Metal Riff
          </Button>
          <Button variant="primary" icon="check" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className={styles.topToolbar}>
        <div className={styles.toolbarGroup}>
          <span className={styles.sectionLabel}>Guitar DI Pickup</span>
          <SegmentedControl<GuitarPickupId>
            ariaLabel="Guitar pickup selection"
            value={board.pickup}
            onChange={(pickup) => onChange({ ...board, pickup })}
            options={[
              { value: 'humbucker-bridge', label: 'Bridge Humbucker' },
              { value: 'humbucker-neck', label: 'Neck Humbucker' },
              { value: 'single-coil', label: 'Single Coil' },
            ]}
          />
          <SegmentedControl<'single' | 'double'>
            ariaLabel="Stereo tracking mode"
            value={board.nam.doubleTrack ? 'double' : 'single'}
            onChange={(mode) =>
              onChange({ ...board, nam: { ...board.nam, doubleTrack: mode === 'double' } })
            }
            options={[
              { value: 'single', label: 'Single Track' },
              { value: 'double', label: 'Double-Track L/R' },
            ]}
          />
        </div>

        <div className={styles.toolbarGroup}>
          <Button variant="secondary" size="sm" icon="music_note" onClick={onAuditionClean}>
            Clean Chord
          </Button>
          <Button variant="secondary" size="sm" icon="bolt" onClick={onAuditionRiff}>
            Metal Riff
          </Button>
        </div>
      </div>

      <div className={styles.presetBar}>
        <span className={styles.sectionLabel}>NAM Quick Rigs</span>
        {RIG_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={styles.presetBtn}
            title={preset.tagline}
            onClick={() => onChange(preset.build())}
          >
            {preset.name}
          </button>
        ))}
      </div>

      <section className={styles.chainSection} aria-label="Active guitar signal chain">
        <div className={styles.chainHeader}>
          <span className={styles.sectionLabel}>Signal Chain (Left → Right)</span>
          <span className={`${styles.chainSummary} mono-tabular`}>{formatChainSummary(board)}</span>
        </div>

        <div className={styles.chainRail}>
          <div className={styles.jackNode}>
            <span className="material-symbols-outlined" aria-hidden="true">
              cable
            </span>
            <span>GUITAR IN</span>
          </div>

          {prePedals.map((pedal, idx) => (
            <div key={pedal.id} style={{ display: 'contents' }}>
              <span className={styles.cableArrow} aria-hidden="true">
                →
              </span>
              <PedalStompbox
                pedal={pedal}
                indexInSlot={idx}
                slotLength={prePedals.length}
                board={board}
                onChange={onChange}
              />
            </div>
          ))}

          <span className={styles.cableArrow} aria-hidden="true">
            →
          </span>

          <div className={`${styles.ampBlockCard} ${board.nam.enabled ? '' : styles.pedalBypassed}`}>
            <div>
              <span className={styles.ampBrandTag}>Neural Amp Modeler</span>
              <div className={styles.ampTitle}>
                {board.nam.activeProfileName || 'Load .nam Capture'}
              </div>
              <p className={styles.ampChar}>
                {bundledProfile?.character ?? 'Custom .nam Neural Capture'}
                {' · '}
                {board.nam.cabEnabled
                  ? `Cab: ${bundledIr?.shortName ?? board.nam.activeIrName ?? 'Cab IR'}`
                  : 'Cab: Bypassed'}
              </p>
            </div>
            <button
              type="button"
              className={styles.footswitchBtn}
              aria-pressed={board.nam.enabled}
              onClick={() =>
                onChange({ ...board, nam: { ...board.nam, enabled: !board.nam.enabled } })
              }
            >
              <span
                className={`${styles.ledDot} ${board.nam.enabled ? styles.ledOn : ''}`}
                aria-hidden="true"
              />
              <span>{board.nam.enabled ? 'NAM Active' : 'Direct DI'}</span>
            </button>
          </div>

          {postPedals.map((pedal, idx) => (
            <div key={pedal.id} style={{ display: 'contents' }}>
              <span className={styles.cableArrow} aria-hidden="true">
                →
              </span>
              <PedalStompbox
                pedal={pedal}
                indexInSlot={idx}
                slotLength={postPedals.length}
                board={board}
                onChange={onChange}
              />
            </div>
          ))}

          <span className={styles.cableArrow} aria-hidden="true">
            →
          </span>

          <div className={styles.jackNode}>
            <span className="material-symbols-outlined" aria-hidden="true">
              speaker
            </span>
            <span>CAB OUT</span>
          </div>
        </div>
      </section>

      <div className={styles.configGrid}>
        <section className={styles.panelBox} aria-label="Neural Amp Modeler configuration">
          <NamAmpPanel board={board} engineStatus={namStatus} onChangeBoard={onChange} />
        </section>

        <section className={styles.panelBox} aria-label="Add stompbox pedals to chain">
          <span className={styles.sectionLabel}>Add Stompbox Pedals</span>
          <div className={styles.catalogGroups}>
            {PEDAL_GROUPS.map((grp) => (
              <div key={grp.category}>
                <div className={styles.knobMeta} style={{ marginBlockEnd: '0.35rem' }}>
                  <span>{grp.label}</span>
                </div>
                <div className={styles.catalogGrid}>
                  {PEDAL_CATALOG.filter((p) => p.category === grp.category).map((pedal) => (
                    <button
                      key={pedal.type}
                      type="button"
                      className={styles.addPedalBtn}
                      style={{ '--pedal-accent': pedal.accentHue } as CSSProperties}
                      onClick={() => onChange(addPedalToBoard(board, pedal.type))}
                    >
                      <span className={styles.addPedalName}>+ {pedal.name}</span>
                      <span className={styles.addPedalDesc}>{pedal.description}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </ModalDialog>
  );
}
