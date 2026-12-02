import { useRef, useState } from 'react';
import type { ThemePreference } from '../domain/types';
import { parseBackup, serializeBackup } from '../domain/backup';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { createInitialPracticeData } from '../state/storage';
import { loadTabLibrary, saveTabLibrary } from '../state/tabLibraryDb';
import { usePractice } from '../state/store';
import { useTheme } from '../state/useTheme';
import { Button, Card, ModalDialog, SegmentedControl } from '../components/ui/Primitives';
import { showAppToast } from '../components/ui/AppToast';
import { AudioInterfaceSettingsCard } from '../components/settings/AudioInterfaceSettingsCard';
import { DesktopStorageCard } from '../components/settings/DesktopStorageCard';
import { GeminiApiSettingsCard } from '../components/settings/GeminiApiSettingsCard';
import { GuitarTuningCard } from '../components/settings/GuitarTuningCard';
import { LocalAiSettingsCard } from '../components/settings/LocalAiSettingsCard';
import { ModelManagerCard } from '../components/settings/ModelManagerCard';
import styles from './SettingsPage.module.css';

export default function SettingsPage() {
  const { data, replaceAllData, resetStatisticsOnly, resetAllData } = usePractice();
  const { preference, systemPrefersDark, setPreference } = useTheme();
  const { isDesktopApp } = getRuntimeCapabilities();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [confirmResetStatsOpen, setConfirmResetStatsOpen] = useState(false);
  const [confirmResetAllOpen, setConfirmResetAllOpen] = useState(false);

  const handleExport = async () => {
    const tabLibrary = await loadTabLibrary();
    const json = serializeBackup(data, tabLibrary);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const link = document.createElement('a');
    link.href = url;
    link.download = `guitarist-tools-backup-${dateStamp}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showAppToast({
      tone: 'success',
      message: `Backup downloaded as JSON (includes practice data + ${tabLibrary.tabs.length} custom Tab Builder tabs).`,
    });
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const result = parseBackup(text, createInitialPracticeData());
    if (!result.ok) {
      showAppToast({ tone: 'danger', message: result.error });
      return;
    }
    replaceAllData(result.data);
    if (result.tabLibrary) {
      await saveTabLibrary(result.tabLibrary);
    }
    showAppToast({
      tone: 'success',
      message: result.tabLibrary
        ? `Backup restored successfully (including ${result.tabLibrary.tabs.length} Tab Builder tabs & folders)!`
        : 'Backup restored successfully!',
    });
  };

  return (
    <div className={styles.page}>
      <header>
        <span className={styles.kicker}>Preferences &amp; Portability</span>
        <h1 className={styles.title}>Settings</h1>
      </header>

      <Card className={styles.section}>
        <div className={styles.rowBetween}>
          <div>
            <h2 className={styles.sectionTitle}>Appearance</h2>
            <p className={styles.sectionSub}>
              Follows your OS color scheme by default, or pin Light / Dark Studio Precision explicitly.
            </p>
          </div>

          <SegmentedControl<ThemePreference>
            ariaLabel="Color scheme preference"
            value={preference}
            onChange={setPreference}
            options={[
              { value: 'system', label: `System (${systemPrefersDark ? 'Dark' : 'Light'})` },
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
            ]}
          />
        </div>
      </Card>

      <LocalAiSettingsCard />
      {isDesktopApp && <ModelManagerCard />}

      <GeminiApiSettingsCard />

      <GuitarTuningCard />

      {isDesktopApp && <AudioInterfaceSettingsCard />}
      {isDesktopApp && <DesktopStorageCard />}

      <Card className={styles.section}>
        <div className={styles.rowBetween}>
          <div>
            <h2 className={styles.sectionTitle}>Portable JSON Snapshot</h2>
            <p className={styles.sectionSub}>
              Export your routines, statistics, pedalboard rigs, and Tab Builder folders &amp; tabs into a single JSON
              snapshot to move seamlessly between Desktop and Web.
            </p>
          </div>

          <div className={styles.btnGroup}>
            <Button variant="primary" icon="download" onClick={() => void handleExport()}>
              Export JSON
            </Button>
            <Button variant="secondary" icon="upload" onClick={() => fileInputRef.current?.click()}>
              Import JSON
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="sr-only"
              onChange={(e) => {
                void handleImportFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      </Card>

      <Card className={styles.section}>
        <div className={styles.rowBetween}>
          <div>
            <h2 className={styles.sectionTitle}>Reset Practice Data</h2>
            <p className={styles.sectionSub}>
              Clear only your practice statistics (streaks, session counts, and BPM logs) while keeping your routines,
              tabs, and rigs — or reset everything back to defaults.
            </p>
          </div>
          <div className={styles.btnGroup}>
            <Button
              variant="secondary"
              icon="bar_chart"
              onClick={() => setConfirmResetStatsOpen(true)}
            >
              Reset Statistics Only
            </Button>
            <Button
              variant="danger"
              icon="restart_alt"
              onClick={() => setConfirmResetAllOpen(true)}
            >
              Reset Everything
            </Button>
          </div>
        </div>
      </Card>

      <ModalDialog
        open={confirmResetStatsOpen}
        title="Reset personal statistics?"
        onClose={() => setConfirmResetStatsOpen(false)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setConfirmResetStatsOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                resetStatisticsOnly();
                setConfirmResetStatsOpen(false);
                showAppToast({
                  tone: 'success',
                  message: 'Practice statistics cleared. Your routines, tabs, and rigs were kept.',
                });
              }}
            >
              Reset Statistics
            </Button>
          </>
        }
      >
        <p className={styles.sectionSub}>
          This clears your practice streak, logged sessions, routine play counts, and BPM logs. Your custom routines,
          tabs, rigs, tuning, and Gemini API key will remain intact.
        </p>
      </ModalDialog>

      <ModalDialog
        open={confirmResetAllOpen}
        title="Reset all practice data?"
        onClose={() => setConfirmResetAllOpen(false)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setConfirmResetAllOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                resetAllData();
                setConfirmResetAllOpen(false);
                showAppToast({ tone: 'success', message: 'All practice data reset to defaults.' });
              }}
            >
              Reset Everything
            </Button>
          </>
        }
      >
        <p className={styles.sectionSub}>
          This removes all locally stored BPM logs, completed sessions, custom routines, and personal song tabs. Export
          a JSON backup first if you want to keep a copy.
        </p>
      </ModalDialog>
    </div>
  );
}
