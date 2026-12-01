import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TabPos } from '../../audio/guitarSynth';
import {
  clampSyncedTabZoom,
  DEFAULT_SYNCED_TAB_ZOOM,
  MAX_SYNCED_TAB_ZOOM,
  MIN_SYNCED_TAB_ZOOM,
  SYNCED_TAB_ZOOM_STEP,
} from '../../domain/trackStudioPrefs';
import {
  resolveSyncedTabCursor,
  resolveSyncedTabPositionToSeconds,
  type SyncedTabCandidate,
  type TabSyncResult,
} from '../../tracks/tabSyncMath';
import { syncTrackTab } from '../../tracks/tracksApi';
import type { PlaybackTimeListener } from '../../tracks/useMultiTrackAudio';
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
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly isPlaying: boolean;
  readonly tabZoom: number;
  readonly onTabZoomChange: (nextZoom: number) => void;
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
  readonly activeSync: TabSyncResult | null;
  readonly userOffsetSec: number;
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly isPlaying: boolean;
  readonly expanded: boolean;
  readonly tabZoom: number;
  readonly onJumpToPos: (pos: TabPos) => void;
}

function formatOffsetMs(offsetSec: number): string {
  const ms = Math.round(offsetSec * 1000);
  if (ms === 0) return '0 ms';
  return `${ms > 0 ? '+' : ''}${ms} ms`;
}

/**
 * Strictly memoized fixed-size compact tab sheet renderer that subscribes directly to the
 * audio clock and ONLY re-renders when the musical `{ bar, step }` cursor actually advances.
 * Keeps SyncedTabPreview controls and outer StemMixer completely untouched during playback.
 */
const SyncedTabSheetContent = memo(function SyncedTabSheetContent({
  tab,
  activeSync,
  userOffsetSec,
  getCurrentTime,
  subscribeTime,
  isPlaying,
  expanded,
  tabZoom,
  onJumpToPos,
}: SyncedTabSheetContentProps) {
  const [cursor, setCursor] = useState<{ readonly bar: number; readonly step: number }>(() => {
    const initial = activeSync
      ? resolveSyncedTabCursor(getCurrentTime(), activeSync.bars, tab.bars, userOffsetSec)
      : null;
    return { bar: initial?.bar ?? -1, step: initial?.step ?? -1 };
  });
  const lastCursorRef = useRef<{ bar: number; step: number }>({ bar: cursor.bar, step: cursor.step });

  useEffect(() => {
    const syncCursor = (timeSec: number) => {
      const next = activeSync
        ? resolveSyncedTabCursor(timeSec, activeSync.bars, tab.bars, userOffsetSec)
        : null;
      const nextBar = next?.bar ?? -1;
      const nextStep = next?.step ?? -1;
      if (nextBar === lastCursorRef.current.bar && nextStep === lastCursorRef.current.step) {
        return;
      }
      lastCursorRef.current = { bar: nextBar, step: nextStep };
      setCursor({ bar: nextBar, step: nextStep });
    };
    syncCursor(getCurrentTime());
    return subscribeTime(syncCursor);
  }, [activeSync, tab.bars, userOffsetSec, getCurrentTime, subscribeTime]);

  const activeCursor = useMemo(
    () => (cursor.bar >= 0 && cursor.step >= 0 ? { bar: cursor.bar, step: cursor.step } : null),
    [cursor.bar, cursor.step],
  );

  const safeZoom = clampSyncedTabZoom(tabZoom);

  const viewportStyle = useMemo(
    () =>
      ({
        blockSize: expanded
          ? undefined
          : `min(44rem, calc(29.5rem * ${Math.max(0.8, Math.min(1.5, safeZoom))}))`,
      }) as CSSProperties,
    [expanded, safeZoom],
  );

  return (
    <>
      <div
        className={expanded ? styles.viewportExpanded : styles.viewportCompact}
        style={viewportStyle}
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
          zoom={safeZoom}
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
  getCurrentTime,
  subscribeTime,
  isPlaying,
  tabZoom,
  onTabZoomChange,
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

  const safeTabZoom = clampSyncedTabZoom(tabZoom);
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
          <div className={styles.rightControls}>
            <div className={styles.offsetGroup} aria-label="Tab zoom controls">
              <span className={styles.selectLabel}>Tab Zoom</span>
              <button
                type="button"
                className={styles.nudgeBtn}
                disabled={safeTabZoom <= MIN_SYNCED_TAB_ZOOM + 0.001}
                aria-label="Zoom out tabs"
                title="Zoom out tabs (saved globally across all songs)"
                onClick={() => onTabZoomChange(safeTabZoom - SYNCED_TAB_ZOOM_STEP)}
              >
                −
              </button>
              <button
                type="button"
                className={styles.nudgeBtn}
                title="Reset tab zoom to 100%"
                onClick={() => onTabZoomChange(DEFAULT_SYNCED_TAB_ZOOM)}
              >
                <span className={styles.offsetReadout}>{Math.round(safeTabZoom * 100)}%</span>
              </button>
              <button
                type="button"
                className={styles.nudgeBtn}
                disabled={safeTabZoom >= MAX_SYNCED_TAB_ZOOM - 0.001}
                aria-label="Zoom in tabs"
                title="Zoom in tabs (saved globally across all songs)"
                onClick={() => onTabZoomChange(safeTabZoom + SYNCED_TAB_ZOOM_STEP)}
              >
                +
              </button>
            </div>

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
          activeSync={activeSync}
          userOffsetSec={userOffsetSec}
          getCurrentTime={getCurrentTime}
          subscribeTime={subscribeTime}
          isPlaying={isPlaying}
          expanded={expanded}
          tabZoom={safeTabZoom}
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
