import { useRef, useState } from 'react';
import type { ThemePreference } from '../domain/types';
import { EXERCISES } from '../data/exercises';
import { parseBackup, serializeBackup } from '../domain/backup';
import { getExerciseStats } from '../domain/progress';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { createInitialPracticeData } from '../state/storage';
import { loadTabLibrary, saveTabLibrary } from '../state/tabLibraryDb';
import { usePractice } from '../state/store';
import { useTheme } from '../state/useTheme';
import { Badge, Button, Card, ModalDialog, SegmentedControl } from '../components/ui/Primitives';
import { BpmSparkline } from '../components/ui/BpmSparkline';
import { AudioInterfaceSettingsCard } from '../components/settings/AudioInterfaceSettingsCard';
import { DesktopStorageCard } from '../components/settings/DesktopStorageCard';
import { GuitarTuningCard } from '../components/settings/GuitarTuningCard';
import styles from './SettingsPage.module.css';

export default function SettingsPage() {
  const { data, replaceAllData, resetAllData } = usePractice();
  const { preference, systemPrefersDark, setPreference } = useTheme();
  const { isDesktopApp } = getRuntimeCapabilities();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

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
    setStatusMessage({
      tone: 'success',
      text: `Backup downloaded as JSON (includes practice data + ${tabLibrary.tabs.length} custom Tab Builder tabs).`,
    });
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const result = parseBackup(text, createInitialPracticeData());
    if (!result.ok) {
      setStatusMessage({ tone: 'danger', text: result.error });
      return;
    }
    replaceAllData(result.data);
    if (result.tabLibrary) {
      await saveTabLibrary(result.tabLibrary);
    }
    setStatusMessage({
      tone: 'success',
      text: result.tabLibrary
        ? `Backup restored successfully (including ${result.tabLibrary.tabs.length} Tab Builder tabs & folders)!`
        : 'Backup restored successfully!',
    });
  };

  const loggedExercises = EXERCISES.map((ex) => ({
    ex,
    stats: getExerciseStats(ex.id, data.bpmLogs),
  })).filter((row) => row.stats.logCount > 0);

  return (
    <div className={styles.page}>
      <header>
        <span className={styles.kicker}>Preferences &amp; Portability</span>
        <h1 className={styles.title}>Progress &amp; Settings</h1>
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

      <GuitarTuningCard />

      {isDesktopApp && <AudioInterfaceSettingsCard />}
      {isDesktopApp && <DesktopStorageCard />}

      <Card className={styles.section}>
        <div className={styles.rowBetween}>
          <div>
            <h2 className={styles.sectionTitle}>Portable JSON Snapshot</h2>
            <p className={styles.sectionSub}>
              Export your BPM progression, curriculum progress, custom routines, pedalboard, and Tab Builder folders &amp;
              tabs into a single JSON snapshot to move seamlessly between Desktop and Web.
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

        {statusMessage && (
          <div className={`${styles.banner} ${styles[`banner_${statusMessage.tone}`]}`} role="status">
            {statusMessage.text}
          </div>
        )}
      </Card>

      <Card className={styles.section}>
        <h2 className={styles.sectionTitle}>BPM Personal Bests</h2>
        {loggedExercises.length === 0 ? (
          <p className={styles.sectionSub}>
            Log your clean BPM inside the Workout Runner to build your tempo progression history.
          </p>
        ) : (
          <div className={styles.pbList}>
            {loggedExercises.map(({ ex, stats }) => (
              <div key={ex.id} className={styles.pbRow}>
                <div>
                  <div className={styles.pbTitle}>{ex.title}</div>
                  <div className={`${styles.pbMeta} mono-tabular`}>
                    PB {stats.bestBpm} BPM · Latest {stats.latestBpm} BPM · {stats.logCount}{' '}
                    {stats.logCount === 1 ? 'log' : 'logs'}
                  </div>
                </div>
                <BpmSparkline entries={stats.history} targetBpm={ex.graduationBpm} />
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className={styles.section}>
        <h2 className={styles.sectionTitle}>Recent Practice Sessions ({data.sessions.length})</h2>
        {data.sessions.length === 0 ? (
          <p className={styles.sectionSub}>Complete your first session to start tracking streaks and weekly minutes.</p>
        ) : (
          <ul className={styles.sessionList}>
            {data.sessions.slice(0, 12).map((s) => (
              <li key={s.id} className={styles.sessionRow}>
                <div>
                  <div className={styles.pbTitle}>{s.workoutName}</div>
                  <div className={`${styles.pbMeta} mono-tabular`}>
                    {new Date(s.dateIso).toLocaleDateString()} · {Math.max(1, Math.round(s.durationSec / 60))} min
                  </div>
                </div>
                <Badge tone="success">{s.completedBlockIds.length} exercises</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className={styles.section}>
        <div className={styles.rowBetween}>
          <div>
            <h2 className={styles.sectionTitle}>Reset Practice Data</h2>
            <p className={styles.sectionSub}>Clears local BPM logs, custom routines, and personal song tabs.</p>
          </div>
          <Button variant="danger" icon="restart_alt" onClick={() => setConfirmResetOpen(true)}>
            Reset Everything
          </Button>
        </div>
      </Card>

      <ModalDialog
        open={confirmResetOpen}
        title="Reset all practice data?"
        onClose={() => setConfirmResetOpen(false)}
        footer={
          <>
            <Button
              variant="danger"
              onClick={() => {
                resetAllData();
                setConfirmResetOpen(false);
                setStatusMessage({ tone: 'success', text: 'All practice data reset to defaults.' });
              }}
            >
              Reset Data
            </Button>
            <Button variant="secondary" autoFocus onClick={() => setConfirmResetOpen(false)}>
              Cancel
            </Button>
          </>
        }
      >
        <p className={styles.sectionSub}>
          This removes all locally stored BPM logs, completed sessions, custom routines, and pasted song tabs. Export a
          JSON backup first if you want to keep a copy.
        </p>
      </ModalDialog>
    </div>
  );
}
