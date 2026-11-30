import { Fragment, useRef, useState } from 'react';
import {
  addPedalToBoard,
  formatChainSummary,
  movePedalInSlot,
  removePedalFromBoard,
  togglePedalBypass,
  togglePedalPosition,
  type PedalboardConfig,
  type PedalInstance,
  type PedalSlotPosition,
  type PedalTypeId,
} from '../../domain/pedalboard';
import { findBundledNamProfile } from '../../domain/namBuiltins';
import { Button, ModalDialog } from '../ui/Primitives';
import { AddBlockModal } from './AddBlockModal';
import { AmpHeadBlock, SpeakerCabBlock } from './AmpAndCabBlocks';
import { PEDAL_HARDWARE } from './pedalVisuals';
import {
  RigBlockContextMenu,
  type RigBlockContextMenuState,
  type RigContextTarget,
} from './RigBlockContextMenu';
import { RigBlockInspector, type SelectedRigBlock } from './RigBlockInspector';
import { StompboxPedal } from './StompboxPedal';
import styles from './RigBuilder.module.css';

interface RigBoardViewProps {
  board: PedalboardConfig;
  namStatus: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  onChangeBoard: (next: PedalboardConfig) => void;
}

/**
 * Tactile dual-rail studio rig rack featuring realistic HTML/CSS Amplifier Head, 4×12 / 2×12 Speaker
 * Cabinet, and 14 iconic guitar pedals. Right-clicking any block opens the contextual menu (including Delete).
 */
export function RigBoardView({ board, namStatus, onChangeBoard }: RigBoardViewProps) {
  const [selectedBlock, setSelectedBlock] = useState<SelectedRigBlock>({ kind: 'nam-amp' });
  const [addModalSlot, setAddModalSlot] = useState<PedalSlotPosition | null>(null);
  const [contextMenu, setContextMenu] = useState<RigBlockContextMenuState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ pedalId: string; label: string } | null>(null);
  const menuSeqRef = useRef(0);

  const prePedals = board.pedals.filter((p) => p.position === 'pre');
  const postPedals = board.pedals.filter((p) => p.position === 'post');

  const resolvedSelection: SelectedRigBlock =
    selectedBlock.kind === 'pedal' && !board.pedals.some((p) => p.id === selectedBlock.id)
      ? { kind: 'nam-amp' }
      : selectedBlock;

  const bundledProfile = board.nam.activeProfileId
    ? findBundledNamProfile(board.nam.activeProfileId)
    : undefined;
  const ampLabel = bundledProfile?.shortName ?? board.nam.activeProfileName ?? 'NAM Amp';

  const openContextMenu = (target: RigContextTarget, x: number, y: number) => {
    menuSeqRef.current += 1;
    setContextMenu({ target, x, y, seq: menuSeqRef.current });
  };

  const openPedalContextMenu = (
    pedal: PedalInstance,
    slotIndex: number,
    slotLength: number,
    x: number,
    y: number,
  ) => {
    const spec = PEDAL_HARDWARE[pedal.type];
    openContextMenu(
      {
        kind: 'pedal',
        pedalId: pedal.id,
        label: `${spec.brand} ${spec.title}`,
        enabled: pedal.enabled,
        position: pedal.position,
        canMoveLeft: slotIndex > 0,
        canMoveRight: slotIndex < slotLength - 1,
      },
      x,
      y,
    );
  };

  const handleAddPedal = (type: PedalTypeId, position: PedalSlotPosition) => {
    const nextBoard = addPedalToBoard(board, type, position);
    onChangeBoard(nextBoard);
    const added = nextBoard.pedals[nextBoard.pedals.length - 1];
    if (added) {
      setSelectedBlock({ kind: 'pedal', id: added.id });
    }
  };

  const handleToggleTargetBypass = (target: RigContextTarget) => {
    if (target.kind === 'pedal') {
      onChangeBoard(togglePedalBypass(board, target.pedalId));
    } else if (target.kind === 'nam-amp') {
      onChangeBoard({ ...board, nam: { ...board.nam, enabled: !board.nam.enabled } });
    } else {
      onChangeBoard({ ...board, nam: { ...board.nam, cabEnabled: !board.nam.cabEnabled } });
    }
  };

  const handleConfirmDeletePedal = () => {
    if (!pendingDelete) return;
    onChangeBoard(removePedalFromBoard(board, pendingDelete.pedalId));
    if (selectedBlock.kind === 'pedal' && selectedBlock.id === pendingDelete.pedalId) {
      setSelectedBlock({ kind: 'nam-amp' });
    }
    setPendingDelete(null);
  };

  return (
    <>
      <div className={styles.chainStrip}>
        <span className="mono-tabular">
          <strong>Signal Chain:</strong> {formatChainSummary(board)}
        </span>
        <span className="mono-tabular" style={{ color: 'var(--text-muted)' }}>
          Click to edit · Footswitch to bypass · Right-click block to move or delete
        </span>
      </div>

      <section className={styles.boardCase} aria-label="Interactive guitar rig pedalboard">
        {/* Top Rail: Real Amp Head + Real Speaker Cabinet + FX Loop Post-FX */}
        <div className={styles.railSection}>
          <div className={styles.railHeader}>
            <span className={styles.railLabel}>Top Rail · Amp Head, Speaker Cabinet &amp; FX Loop (Post)</span>
            <span className={styles.railFlowHint}>AMP HEAD → SPEAKER CAB → POST FX → STEREO OUT</span>
          </div>

          <div className={styles.railTrack}>
            <AmpHeadBlock
              nam={board.nam}
              profileLabel={ampLabel}
              selected={resolvedSelection.kind === 'nam-amp'}
              onSelect={() => setSelectedBlock({ kind: 'nam-amp' })}
              onToggleBypass={() =>
                onChangeBoard({ ...board, nam: { ...board.nam, enabled: !board.nam.enabled } })
              }
              onContextMenuOpen={(x, y) =>
                openContextMenu(
                  { kind: 'nam-amp', label: ampLabel, enabled: board.nam.enabled },
                  x,
                  y,
                )
              }
            />

            <span className={styles.signalArrow} aria-hidden="true">
              →
            </span>

            <SpeakerCabBlock
              nam={board.nam}
              selected={resolvedSelection.kind === 'cab-ir'}
              onSelect={() => setSelectedBlock({ kind: 'cab-ir' })}
              onToggleBypass={() =>
                onChangeBoard({
                  ...board,
                  nam: { ...board.nam, cabEnabled: !board.nam.cabEnabled },
                })
              }
              onContextMenuOpen={(x, y) =>
                openContextMenu(
                  {
                    kind: 'cab-ir',
                    label: board.nam.activeIrName ?? 'Speaker Cabinet IR',
                    enabled: board.nam.enabled && board.nam.cabEnabled,
                  },
                  x,
                  y,
                )
              }
            />

            {postPedals.map((pedal, idx) => (
              <Fragment key={pedal.id}>
                <span className={styles.signalArrow} aria-hidden="true">
                  →
                </span>
                <StompboxPedal
                  pedal={pedal}
                  selected={resolvedSelection.kind === 'pedal' && resolvedSelection.id === pedal.id}
                  onSelect={() => setSelectedBlock({ kind: 'pedal', id: pedal.id })}
                  onToggleBypass={() => onChangeBoard(togglePedalBypass(board, pedal.id))}
                  onContextMenuOpen={(x, y) =>
                    openPedalContextMenu(pedal, idx, postPedals.length, x, y)
                  }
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
            <span className={styles.railFlowHint}>GUITAR IN → DYNAMICS / DRIVE → AMP INPUT</span>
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
                  onContextMenuOpen={(x, y) =>
                    openPedalContextMenu(pedal, idx, prePedals.length, x, y)
                  }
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
      />

      <AddBlockModal
        open={addModalSlot !== null}
        targetPosition={addModalSlot ?? 'pre'}
        onSelectType={handleAddPedal}
        onClose={() => setAddModalSlot(null)}
      />

      <RigBlockContextMenu
        menuState={contextMenu}
        onClose={() => setContextMenu(null)}
        onConfigure={(target) => {
          if (target.kind === 'pedal') setSelectedBlock({ kind: 'pedal', id: target.pedalId });
          else setSelectedBlock({ kind: target.kind });
        }}
        onToggleBypass={handleToggleTargetBypass}
        onToggleSlot={(pedalId) => onChangeBoard(togglePedalPosition(board, pedalId))}
        onMovePedal={(pedalId, dir) => onChangeBoard(movePedalInSlot(board, pedalId, dir))}
        onRequestDeletePedal={(pedalId, label) => setPendingDelete({ pedalId, label })}
      />

      <ModalDialog
        open={pendingDelete !== null}
        title="Delete block from signal chain?"
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <Button variant="danger" onClick={handleConfirmDeletePedal}>
              Delete Block
            </Button>
            <Button variant="secondary" autoFocus onClick={() => setPendingDelete(null)}>
              Cancel
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          Remove <strong>{pendingDelete?.label}</strong> from the current rig signal chain?
        </p>
      </ModalDialog>
    </>
  );
}
