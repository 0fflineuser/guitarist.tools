import { memo, useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { TabPos } from '../../audio/guitarSynth';
import {
  resolveSyncedTabCursor,
  resolveSyncedTabPositionToSeconds,
  type SyncedTabCandidate,
  type TabSyncResult,
} from '../../tracks/tabSyncMath';
import { syncTrackTab } from '../../tracks/tracksApi';
import { TabSheetView } from '../tabs/TabSheetView';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from './SyncedTabPreview.module.css';

const EMPTY_MATCH_MAP: Record<string, 'hit' | 'miss'> = {};
const NOOP_LOOP_CHANGE = () => {};

interface SyncedTabPreviewProps {
  readonly apiBaseUrl: string;
  readonly jobId: string;
  readonly candidates: readonly SyncedTabCandidate[];
  readonly selectedKey: string;
  readonly autoMatchedKey: string | null;
  readonly currentTime: number;
  readonly isPlaying: boolean;
  readonly onSelectKey: (key: string) => void;
  readonly onSeekSong: (timeSeconds: number) => void;
  readonly onClose: () => void;
  readonly onSyncReady?: (
    sync: TabSyncResult,
    tab: SyncedTabCandidate,
    userOffsetSec: number,
  ) => void;
}

interface SyncedTabSheetContentProps {
  readonly tab: SyncedTabCandidate;
  readonly activeBar: number;
  readonly activeStep: number;
  readonly isPlaying: boolean;
  readonly expanded: boolean;
  readonly onJumpToPos: (pos: TabPos) => void;
}

function formatOffsetMs(offsetSec: number): string {
  const ms = Math.round(offsetSec * 1000);
  if (ms === 0) return '0 ms';
  return `${ms > 0 ? '+' : ''}${ms} ms`;
}

/**
 * Strictly memoized fixed-size compact tab sheet renderer that ONLY re-renders when
 * primitive `activeBar` or `activeStep` advances (never on 60fps `currentTime` ticks).
 * Displays 3 compact rows by default with as many fixed-size measures per row as fit.
 */
const SyncedTabSheetContent = memo(function SyncedTabSheetContent({
  tab,
  activeBar,
  activeStep,
  isPlaying,
  expanded,
  onJumpToPos,
}: SyncedTabSheetContentProps) {
  const activeCursor = useMemo(
    () => (activeBar >= 0 && activeStep >= 0 ? { bar: activeBar, step: activeStep } : null),
    [activeBar, activeStep],
  );

  return (
    <>
      <div
        className={expanded ? styles.viewportExpanded : styles.viewportCompact}
        data-tab-scroll-viewport="true"
        aria-label="Synchronized guitar tablature viewport"
      >
        <TabSheetView
          bars={tab.bars}
          bpm={tab.bpm}
          tuning={tab.tuning}
          activeCursor={activeCursor}
          matchMap={EMPTY_MATCH_MAP}
          loopEnabled={false}
          loopRange={null}
          isPlaying={isPlaying}
          showTopMeta={false}
          autoScrollMode="container-top"
          onLoopRangeChange={NOOP_LOOP_CHANGE}
          onJumpToPos={onJumpToPos}
        />
      </div>
      <div className={styles.hintFooter}>
        <span>
          Click any bar or note to seek the song · Fixed-size compact layout
        </span>
        {activeCursor && (
          <span>
            Bar {tab.bars[activeCursor.bar]?.barNumber ?? activeCursor.bar + 1} /{' '}
            {tab.bars.length}
          </span>
        )}
      </div>
    </>
  );
});

export const SyncedTabPreview = memo(function SyncedTabPreview({
  apiBaseUrl,
  jobId,
  candidates,
  selectedKey,
  autoMatchedKey,
  currentTime,
  isPlaying,
  onSelectKey,
  onSeekSong,
  onClose,
  onSyncReady,
}: SyncedTabPreviewProps) {
  const selectId = useId();
  const [syncResult, setSyncResult] = useState<TabSyncResult | null>(null);
  const [syncedForKey, setSyncedForKey] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [userOffsetSec, setUserOffsetSec] = useState(0);
  const [expanded, setExpanded] = useState(false);

  const selectedTab = useMemo(
    () => candidates.find((c) => c.key === selectedKey) ?? null,
    [candidates, selectedKey],
  );

  const runSync = useCallback(
    async (tab: SyncedTabCandidate, force: boolean) => {
      setIsSyncing(true);
      setSyncError(null);
      try {
        const result = await syncTrackTab(apiBaseUrl, jobId, {
          bpm: tab.bpm,
          role: tab.role,
          bars: tab.bars,
          force,
        });
        setSyncResult(result);
        setSyncedForKey(tab.key);
      } catch (err: unknown) {
        setSyncError(
          err instanceof Error ? err.message : 'Failed to synchronize tablature with audio.',
        );
      } finally {
        setIsSyncing(false);
      }
    },
    [apiBaseUrl, jobId],
  );

  useEffect(() => {
    if (!selectedTab) return;
    let cancelled = false;
    const syncSelected = async () => {
      try {
        const result = await syncTrackTab(apiBaseUrl, jobId, {
          bpm: selectedTab.bpm,
          role: selectedTab.role,
          bars: selectedTab.bars,
          force: false,
        });
        if (cancelled) return;
        setSyncResult(result);
        setSyncedForKey(selectedTab.key);
        setSyncError(null);
      } catch (err: unknown) {
        if (cancelled) return;
        setSyncError(
          err instanceof Error ? err.message : 'Failed to synchronize tablature with audio.',
        );
      } finally {
        if (!cancelled) setIsSyncing(false);
      }
    };
    void syncSelected();
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, jobId, selectedTab]);

  const activeSync = syncedForKey === selectedTab?.key ? syncResult : null;
  const isPendingSync = Boolean(selectedTab && !activeSync && !syncError) || isSyncing;

  useEffect(() => {
    if (activeSync && selectedTab && onSyncReady) {
      onSyncReady(activeSync, selectedTab, userOffsetSec);
    }
  }, [activeSync, selectedTab, userOffsetSec, onSyncReady]);

  // Compute primitive bar & step indices so memoized SyncedTabSheetContent skips 60fps no-op renders
  const resolvedCursor =
    selectedTab && activeSync
      ? resolveSyncedTabCursor(currentTime, activeSync.bars, selectedTab.bars, userOffsetSec)
      : null;
  const activeBar = resolvedCursor?.bar ?? -1;
  const activeStep = resolvedCursor?.step ?? -1;

  const handleJumpToPos = useCallback(
    (pos: TabPos) => {
      if (!selectedTab || !activeSync) return;
      const targetSec = resolveSyncedTabPositionToSeconds(
        pos,
        activeSync.bars,
        selectedTab.bars,
        userOffsetSec,
      );
      if (targetSec !== null) {
        onSeekSong(targetSec);
      }
    },
    [selectedTab, activeSync, userOffsetSec, onSeekSong],
  );

  const confidencePct = activeSync ? Math.round(activeSync.confidence * 100) : null;

  return (
    <Card className={styles.panel}>
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <span className={`material-symbols-outlined ${styles.titleIcon}`} aria-hidden="true">
            library_music
          </span>
          <h2 className={styles.heading}>Synced Tabs</h2>
          {isPendingSync ? (
            <Badge tone="info">Syncing with guitar stem…</Badge>
          ) : activeSync ? (
            <Badge tone="success">
              Synced · {confidencePct}% ({activeSync.stem_used})
            </Badge>
          ) : selectedTab ? (
            <Badge tone="neutral">Ready</Badge>
          ) : (
            <Badge tone="neutral">Select a Tab</Badge>
          )}
          {selectedTab && selectedTab.key === autoMatchedKey && (
            <Badge tone="accent">Auto-Matched</Badge>
          )}
        </div>

        <div className={styles.actionsRight}>
          <Button
            variant="ghost"
            size="sm"
            icon={expanded ? 'unfold_less' : 'unfold_more'}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? '3-Row View' : 'Expand'}
          </Button>
          {selectedTab && (
            <Button
              variant="ghost"
              size="sm"
              icon="sync"
              disabled={isPendingSync}
              title="Re-run guitar-stem synchronization for this tab"
              onClick={() => void runSync(selectedTab, true)}
            >
              Re-Sync
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            icon="close"
            aria-label="Close Synced Tabs"
            onClick={onClose}
          >
            Close
          </Button>
        </div>
      </div>

      <div className={styles.controlsBar}>
        <div className={styles.selectorGroup}>
          <label htmlFor={selectId} className={styles.selectLabel}>
            Tab Source
          </label>
          <select
            id={selectId}
            className={styles.select}
            value={selectedKey}
            onChange={(e) => {
              setSyncError(null);
              setUserOffsetSec(0);
              onSelectKey(e.target.value);
            }}
          >
            {candidates.length === 0 ? (
              <option value="">No tabs in Tabs Library or Tab Builder yet</option>
            ) : (
              <>
                {!selectedKey && <option value="">Choose an existing tab to synchronize…</option>}
                {candidates.map((cand) => (
                  <option key={cand.key} value={cand.key}>
                    {cand.title}
                    {cand.artist ? ` — ${cand.artist}` : ''} · {cand.trackName} ({cand.bars.length}{' '}
                    bars)
                  </option>
                ))}
              </>
            )}
          </select>
        </div>

        {selectedTab && (
          <div className={styles.offsetGroup} aria-label="Tab cursor timing nudge">
            <span className={styles.selectLabel}>Sync Nudge</span>
            <button
              type="button"
              className={styles.nudgeBtn}
              title="Shift tab cursor 50ms earlier"
              onClick={() => setUserOffsetSec((prev) => Math.max(-2, prev - 0.05))}
            >
              -50ms
            </button>
            <button
              type="button"
              className={styles.nudgeBtn}
              title="Reset sync offset to 0ms"
              onClick={() => setUserOffsetSec(0)}
            >
              <span className={styles.offsetReadout}>{formatOffsetMs(userOffsetSec)}</span>
            </button>
            <button
              type="button"
              className={styles.nudgeBtn}
              title="Shift tab cursor 50ms later"
              onClick={() => setUserOffsetSec((prev) => Math.min(2, prev + 0.05))}
            >
              +50ms
            </button>
          </div>
        )}
      </div>

      {syncError && (
        <div role="alert" className={styles.errorBox}>
          <span className="material-symbols-outlined" aria-hidden="true">
            error
          </span>
          <span>{syncError}</span>
        </div>
      )}

      {selectedTab ? (
        <SyncedTabSheetContent
          tab={selectedTab}
          activeBar={activeBar}
          activeStep={activeStep}
          isPlaying={isPlaying}
          expanded={expanded}
          onJumpToPos={handleJumpToPos}
        />
      ) : (
        <div className={styles.statusNote}>
          <span className="material-symbols-outlined" aria-hidden="true">
            info
          </span>
          <span>
            {candidates.length === 0
              ? 'Upload a tab in Tabs or create one in Tab Builder, then open this preview to synchronize it with your song.'
              : 'No exact title match was found automatically — pick any tab from the dropdown above to synchronize it with this track.'}
          </span>
        </div>
      )}
    </Card>
  );
});
