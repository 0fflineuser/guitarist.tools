import { describe, expect, it } from 'vitest';
import {
  addPedalToBoard,
  clonePedalboardConfig,
  createDefaultPedalboard,
  createDefaultSavedRigs,
  formatChainSummary,
  movePedalInSlot,
  PEDAL_CATALOG,
  removePedalFromBoard,
  RIG_PRESETS,
  selectNamProfile,
  togglePedalBypass,
  togglePedalPosition,
  updatePedalParam,
} from './pedalboard';
import { BUNDLED_CABINET_IRS, BUNDLED_NAM_PROFILES } from './namBuiltins';

describe('NAM-powered pedalboard domain model', () => {
  it('routes every Quick Rig preset exclusively through real bundled NAM captures and .wav Cab IRs', () => {
    expect(BUNDLED_NAM_PROFILES.length).toBe(6);
    expect(BUNDLED_CABINET_IRS.length).toBe(3);
    expect(PEDAL_CATALOG.length).toBeGreaterThanOrEqual(10);

    for (const preset of RIG_PRESETS) {
      const board = preset.build();
      expect(board.nam.enabled).toBe(true);
      expect(board.nam.activeProfileId).toBeTruthy();
      expect(board.nam.cabEnabled).toBe(true);
      expect(board.nam.activeIrId).toBeTruthy();
    }
  });

  it('switches NAM profiles with matched Cab IRs and reorders/bypasses/removes pedals cleanly', () => {
    let board = createDefaultPedalboard();
    board = selectNamProfile(board, 'nam-jcm800', 'Marshall JCM800 (NAM)', 'ir-celestion');
    expect(board.nam.activeProfileId).toBe('nam-jcm800');
    expect(board.nam.activeIrId).toBe('ir-celestion');

    board = addPedalToBoard(board, 'ds1');
    const preBefore = board.pedals.filter((p) => p.position === 'pre');
    expect(preBefore.length).toBe(2);
    const secondPreId = preBefore[1]!.id;

    board = movePedalInSlot(board, secondPreId, -1);
    const preAfter = board.pedals.filter((p) => p.position === 'pre');
    expect(preAfter[0]!.id).toBe(secondPreId);

    board = updatePedalParam(board, secondPreId, 'dist', 85);
    expect(board.pedals.find((p) => p.id === secondPreId)?.params.dist).toBe(85);
    board = togglePedalBypass(board, secondPreId);
    expect(formatChainSummary(board)).not.toContain('DS-1');

    board = togglePedalBypass(board, secondPreId);
    board = togglePedalPosition(board, secondPreId);
    expect(board.pedals.find((p) => p.id === secondPreId)?.position).toBe('post');
    expect(formatChainSummary(board)).toContain('JCM800 NAM + Celestion Cab → DS-1');

    board = removePedalFromBoard(board, secondPreId);
    expect(board.pedals.some((p) => p.id === secondPreId)).toBe(false);
  });

  it('includes expanded iconic pedals, supports explicit rail placement, and deep-clones saved rigs', () => {
    const types = new Set(PEDAL_CATALOG.map((p) => p.type));
    expect(types.has('blues-driver')).toBe(true);
    expect(types.has('fuzz')).toBe(true);
    expect(types.has('phaser')).toBe(true);
    expect(types.has('tremolo')).toBe(true);
    expect(PEDAL_CATALOG.length).toBe(14);

    const saved = createDefaultSavedRigs();
    expect(saved.length).toBe(RIG_PRESETS.length);
    const cloned = clonePedalboardConfig(saved[0]!.board);
    const updated = addPedalToBoard(cloned, 'tremolo', 'post');
    expect(updated.pedals.at(-1)?.position).toBe('post');
    expect(saved[0]!.board.pedals.length).toBe(cloned.pedals.length);
  });
});
