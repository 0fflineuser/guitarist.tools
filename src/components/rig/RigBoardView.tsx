import { Fragment, useState } from 'react';
import {
  addPedalToBoard,
  formatChainSummary,
  togglePedalBypass,
  type PedalboardConfig,
  type PedalSlotPosition,
  type PedalTypeId,
} from '../../domain/pedalboard';
import { findBundledCabinetIr, findBundledNamProfile } from '../../domain/namBuiltins';
import { AddBlockModal } from './AddBlockModal';
import { RigBlockInspector, type SelectedRigBlock } from './RigBlockInspector';
import { CabIrStompbox, NamAmpStompbox, StompboxPedal } from './StompboxPedal';
import styles from './RigBuilder.module.css';

interface RigBoardViewProps {
  board: PedalboardConfig;
  namStatus: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  onChangeBoard: (next: PedalboardConfig) => void;
}

/**
 * Tactile dual-rail studio pedalboard inspired by hardware stompbox racks.
 * Click any stompbox, NAM Amp Head, or Cabinet IR to configure it below; click its footswitch
 * to bypass/engage live; click "+ Add Block" on either rail to expand the signal chain.
 */
export function RigBoardView({ board, namStatus, onChangeBoard }: RigBoardViewProps) {
  const [selectedBlock, setSelectedBlock] = useState<SelectedRigBlock>({ kind: 'nam-amp' });
  const [addModalSlot, setAddModalSlot] = useState<PedalSlotPosition | null>(null);

  const prePedals = board.pedals.filter((p) => p.position === 'pre');
  const postPedals = board.pedals.filter((p) => p.position === 'post');

  // If the previously selected pedal was removed (e.g. via preset switch), fall back to NAM Amp
  const resolvedSelection: SelectedRigBlock =
    selectedBlock.kind === 'pedal' && !board.pedals.some((p) => p.id === selectedBlock.id)
      ? { kind: 'nam-amp' }
      : selectedBlock;

  const bundledProfile = board.nam.activeProfileId
    ? findBundledNamProfile(board.nam.activeProfileId)
    : undefined;
  const bundledIr = board.nam.activeIrId ? findBundledCabinetIr(board.nam.activeIrId) : undefined;

  const ampLabel = bundledProfile?.shortName ?? board.nam.activeProfileName ?? 'NAM Amp';
  const irLabel = bundledIr?.shortName ?? board.nam.activeIrName ?? 'Cab IR';

  const handleAddPedal = (type: PedalTypeId, position: PedalSlotPosition) => {
    const nextBoard = addPedalToBoard(board, type, position);
    onChangeBoard(nextBoard);
    const added = nextBoard.pedals[nextBoard.pedals.length - 1];
    if (added) {
      setSelectedBlock({ kind: 'pedal', id: added.id });
    }
  };

  return (
    <>
      <div className={styles.chainStrip}>
        <span className="mono-tabular">
          <strong>Signal Chain:</strong> {formatChainSummary(board)}
        </span>
        <span className="mono-tabular" style={{ color: 'var(--text-muted)' }}>
          Click a block to edit · Click footswitch to bypass
        </span>
      </div>

      <section className={styles.boardCase} aria-label="Interactive guitar rig pedalboard">
        {/* Top Rail: NAM Amp Head + Cabinet IR + FX Loop (Post-Amp Modulation / Delay / Reverb) */}
        <div className={styles.railSection}>
          <div className={styles.railHeader}>
            <span className={styles.railLabel}>Top Rail · Amp, Cabinet IR &amp; FX Loop (Post)</span>
            <span className={styles.railFlowHint}>AMP → CAB IR → POST FX → STEREO OUT</span>
          </div>

          <div className={styles.railTrack}>
            <NamAmpStompbox
              activeProfileId={board.nam.activeProfileId}
              profileLabel={ampLabel}
              enabled={board.nam.enabled}
              selected={resolvedSelection.kind === 'nam-amp'}
              onSelect={() => setSelectedBlock({ kind: 'nam-amp' })}
              onToggleBypass={() =>
                onChangeBoard({ ...board, nam: { ...board.nam, enabled: !board.nam.enabled } })
              }
            />

            <span className={styles.signalArrow} aria-hidden="true">
              →
            </span>

            <CabIrStompbox
              irLabel={irLabel}
              enabled={board.nam.enabled && board.nam.cabEnabled}
              selected={resolvedSelection.kind === 'cab-ir'}
              onSelect={() => setSelectedBlock({ kind: 'cab-ir' })}
              onToggleBypass={() =>
                onChangeBoard({
                  ...board,
                  nam: { ...board.nam, cabEnabled: !board.nam.cabEnabled },
                })
              }
            />

            {postPedals.map((pedal) => (
              <Fragment key={pedal.id}>
                <span className={styles.signalArrow} aria-hidden="true">
                  →
                </span>
                <StompboxPedal
                  pedal={pedal}
                  selected={resolvedSelection.kind === 'pedal' && resolvedSelection.id === pedal.id}
                  onSelect={() => setSelectedBlock({ kind: 'pedal', id: pedal.id })}
                  onToggleBypass={() => onChangeBoard(togglePedalBypass(board, pedal.id))}
                />
              </Fragment>
            ))}

            <button
              type="button"
              className={styles.addBlockSlot}
              onClick={() => setAddModalSlot('post')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                add_circle
              </span>
              <span>Add FX</span>
            </button>
          </div>
        </div>

        {/* Bottom Rail: Front of Amp (Dynamics, Overdrive, Distortion, Fuzz, EQ) */}
        <div className={styles.railSection}>
          <div className={styles.railHeader}>
            <span className={styles.railLabel}>Bottom Rail · Front of Amp (Pre-Amp Input)</span>
            <span className={styles.railFlowHint}>GUITAR IN → DYNAMICS / DRIVE → AMP</span>
          </div>

          <div className={styles.railTrack}>
            {prePedals.map((pedal, idx) => (
              <Fragment key={pedal.id}>
                {idx > 0 && (
                  <span className={styles.signalArrow} aria-hidden="true">
                    →
                  </span>
                )}
                <StompboxPedal
                  pedal={pedal}
                  selected={resolvedSelection.kind === 'pedal' && resolvedSelection.id === pedal.id}
                  onSelect={() => setSelectedBlock({ kind: 'pedal', id: pedal.id })}
                  onToggleBypass={() => onChangeBoard(togglePedalBypass(board, pedal.id))}
                />
              </Fragment>
            ))}

            <button
              type="button"
              className={styles.addBlockSlot}
              onClick={() => setAddModalSlot('pre')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                add_circle
              </span>
              <span>Add Pedal</span>
            </button>
          </div>
        </div>
      </section>

      <RigBlockInspector
        board={board}
        selectedBlock={resolvedSelection}
        namStatus={namStatus}
        onChangeBoard={onChangeBoard}
        onAfterDeletePedal={() => setSelectedBlock({ kind: 'nam-amp' })}
      />

      <AddBlockModal
        open={addModalSlot !== null}
        targetPosition={addModalSlot ?? 'pre'}
        onSelectType={handleAddPedal}
        onClose={() => setAddModalSlot(null)}
      />
    </>
  );
}
