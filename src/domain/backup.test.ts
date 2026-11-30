import { describe, expect, it } from 'vitest';
import { createDefaultTabLibrary } from './tabBuilder';
import { createInitialPracticeData } from '../state/storage';
import { parseBackup, serializeBackup } from './backup';

describe('backup (portable v2/v3 serialization)', () => {
  it('round-trips both PracticeData and TabLibraryState in schema v3', () => {
    const practice = { ...createInitialPracticeData(), activeStageId: 'stage-3' };
    const tabLibrary = createDefaultTabLibrary();

    const json = serializeBackup(practice, tabLibrary);
    const parsed = parseBackup(json, createInitialPracticeData());

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.activeStageId).toBe('stage-3');
    expect(parsed.tabLibrary?.folders.length).toBe(tabLibrary.folders.length);
    expect(parsed.tabLibrary?.tabs.length).toBe(tabLibrary.tabs.length);
  });

  it('remains backward-compatible with legacy schema v2 backups', () => {
    const legacy = JSON.stringify({
      app: 'guitarist.tools',
      schemaVersion: 2,
      exportedAt: '2026-01-01T00:00:00.000Z',
      data: { ...createInitialPracticeData(), metronomeSound: 'cowbell' },
    });

    const parsed = parseBackup(legacy, createInitialPracticeData());

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.metronomeSound).toBe('cowbell');
    expect(parsed.tabLibrary).toBeUndefined();
  });

  it('rejects malformed or unsupported backup files safely', () => {
    const bad = parseBackup('{"app":"other","schemaVersion":99}', createInitialPracticeData());
    expect(bad.ok).toBe(false);
  });
});
