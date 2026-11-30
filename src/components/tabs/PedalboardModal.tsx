import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  clonePedalboardConfig,
  formatChainSummary,
  type PedalboardConfig,
  type SavedRigPreset,
} from '../../domain/pedalboard';
import { usePractice } from '../../state/store';
import { RigBoardView } from '../rig/RigBoardView';
import { Button, ModalDialog } from '../ui/Primitives';
import rigStyles from '../rig/RigBuilder.module.css';

interface PedalboardModalProps {
  open: boolean;
  board: PedalboardConfig;
  namStatus: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  onChange: (next: PedalboardConfig) => void;
  onAuditionClean: () => void;
  onAuditionRiff: () => void;
  onClose: () => void;
}

/**
 * In-place Guitar Rig configurator modal sharing the full dual-rail tactile Stompbox + NAM Rig Builder UI.
 * Supports switching saved rigs, quick-saving a custom preset, auditioning riffs, or jumping to Studio -> Rig Builder.
 */
export function PedalboardModal({
  open,
  board,
  namStatus,
  onChange,
  onAuditionClean,
  onAuditionRiff,
  onClose,
}: PedalboardModalProps) {
  const { data, selectRigPreset, saveRigPreset } = usePractice();
  const [newRigName, setNewRigName] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const handleQuickSave = () => {
    const trimmed = newRigName.trim();
    if (!trimmed) return;
    const preset: SavedRigPreset = {
      id: `rig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      tagline: formatChainSummary(board),
      isFactory: false,
      board: clonePedalboardConfig(board),
      updatedAt: new Date().toISOString(),
    };
    saveRigPreset(preset);
    setNewRigName('');
    setSavedNotice(`Saved "${trimmed}" to your rigs.`);
  };

  return (
    <ModalDialog
      open={open}
      title="Guitar Rig & Stompbox Pedalboard"
      size="xl"
      onClose={onClose}
      footer={
        <>
          <Link
            to="/rig-builder"
            onClick={onClose}
            style={{
              marginInlineEnd: 'auto',
              fontSize: 'var(--text-xs)',
              color: 'var(--accent-primary)',
              fontWeight: 500,
            }}
          >
            Open Full Rig Builder →
          </Link>
          <Button variant="secondary" size="sm" icon="music_note" onClick={onAuditionClean}>
            Test Chord
          </Button>
          <Button variant="secondary" size="sm" icon="electric_bolt" onClick={onAuditionRiff}>
            Test Riff
          </Button>
          <Button variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className={rigStyles.page}>
        <div className={rigStyles.presetBar}>
          <div className={rigStyles.presetFields}>
            <label className={rigStyles.fieldCol}>
              <span>Load Saved Rig</span>
              <select
                value={data.activeRigId ?? ''}
                onChange={(e) => {
                  if (e.target.value) {
                    selectRigPreset(e.target.value);
                    setSavedNotice(null);
                  }
                }}
              >
                {data.savedRigs.map((rig) => (
                  <option key={rig.id} value={rig.id}>
                    {rig.name}
                  </option>
                ))}
              </select>
            </label>

            <label className={rigStyles.fieldCol} style={{ flex: 1 }}>
              <span>Save Current Setup as New Preset</span>
              <input
                type="text"
                value={newRigName}
                placeholder="Name new preset (e.g. Studio Lead)…"
                onChange={(e) => setNewRigName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleQuickSave();
                  }
                }}
              />
            </label>
          </div>

          <Button
            variant="secondary"
            size="sm"
            icon="save"
            disabled={!newRigName.trim()}
            onClick={handleQuickSave}
          >
            Save Preset
          </Button>
        </div>

        {savedNotice && (
          <p role="status" style={{ fontSize: 'var(--text-xs)', color: 'var(--status-success)' }}>
            {savedNotice}
          </p>
        )}

        <RigBoardView
          board={board}
          namStatus={namStatus}
          onChangeBoard={onChange}
        />
      </div>
    </ModalDialog>
  );
}
