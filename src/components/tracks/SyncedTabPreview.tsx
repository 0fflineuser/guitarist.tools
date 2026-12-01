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

const BARS_PER_LINE = 4;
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
}

interface SyncedTabSheetContentProps {
  readonly tab: SyncedTabCandidate;
  readonly activeBar: number;
  readonly activeStep: number;
  readonly isPlaying: boolean;
  readonly viewMode: 'two-line' | 'full';
  readonly manualLineIdx: number;
  readonly onManualLineChange: (nextLineIdx: number) => void;
  readonly onJumpToPos: (pos: TabPos) => void;
}

function formatOffsetMs(offsetSec: number): string {
  const ms = Math.round(offsetSec * 1000);
  if (ms === 0) return '0 ms';
  return `${ms > 0 ? '+' : ''}${ms} ms`;
}

function formatLineBarRange(bars: readonly { readonly barNumber?: number; readonly index: number }[]): string {
  if (bars.length === 0) return '';
  const first = bars[0]!;
  const last = bars[bars.length - 1]!;
  const startNo = first.barNumber ?? first.index + 1;
  const endNo = last.barNumber ?? last.index + 1;
  return startNo === endNo ? `Bar ${startNo}` : `Bars ${startNo}–${endNo}`;
}

/**
 * Strictly memoized tab sheet renderer that ONLY re-renders when primitive `activeBar` or
 * `activeStep` actually advances (never on 60fps `currentTime` ticks between notes!).
 */
const SyncedTabSheetContent = memo(function SyncedTabSheetContent({
  tab,
  activeBar,
  activeStep,
  isPlaying,
  viewMode,
  manualLineIdx,
  onManualLineChange,
  onJumpToPos,
}: SyncedTabSheetContentProps) {
  const totalLines = Math.max(1, Math.ceil(tab.bars.length / BARS_PER_LINE));
  const activeCursor = useMemo(
    () => (activeBar >= 0 && activeStep >= 0 ? { bar: activeBar, step: activeStep } : null),
    [activeBar, activeStep],
  );

  const activeLineIdx = activeBar >= 0 ? Math.floor(activeBar / BARS_PER_LINE) : -1;
  const displayedLineIdx =
    activeLineIdx >= 0
      ? Math.min(totalLines - 1, activeLineIdx)
      : Math.max(0, Math.min(totalLines - 1, manualLineIdx));

  const currentLineBars = useMemo(
    () => tab.bars.slice(displayedLineIdx * BARS_PER_LINE, (displayedLineIdx + 1) * BARS_PER_LINE),
    [tab.bars, displayedLineIdx],
  );

  const nextLineBars = useMemo(
    () =>
      displayedLineIdx + 1 < totalLines
        ? tab.bars.slice(
            (displayedLineIdx + 1) * BARS_PER_LINE,
            (displayedLineIdx + 2) * BARS_PER_LINE,
          )
        : [],
    [tab.bars, displayedLineIdx, totalLines],
  );

  const currentSection = currentLineBars.find((b) => b.section)?.section;
  const nextSection = nextLineBars.find((b) => b.section)?.section;

  if (viewMode === 'full') {
    return (
      <>
        <div
          className={styles.viewportFull}
          data-tab-scroll-viewport="true"
          aria-label="Full synchronized guitar tablature viewport"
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
            autoScrollMode="container-top"
            onLoopRangeChange={NOOP_LOOP_CHANGE}
            onJumpToPos={onJumpToPos}
          />
        </div>
        <div className={styles.hintFooter}>
          <span>
            Visual follow-along only (no synthetic guitar audio) — click any bar or note to seek
            the song.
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
  }

  return (
    <>
      <div className={styles.twoLineStage} aria-label="Current and upcoming tablature lines">
        <div className={`${styles.lineCard} ${styles.lineCardActive}`}>
          <div className={styles.lineCardHeader}>
            <span className={styles.lineTagActive}>
              {activeLineIdx >= 0 ? 'Current Line' : 'Starting Line'}
              {currentSection ? ` · ${currentSection}` : ''}
            </span>
            <span className={styles.lineRangeMeta}>
              Line {displayedLineIdx + 1}/{totalLines} · {formatLineBarRange(currentLineBars)}
            </span>
          </div>
          <TabSheetView
            bars={currentLineBars}
            bpm={tab.bpm}
            tuning={tab.tuning}
            activeCursor={activeCursor}
            matchMap={EMPTY_MATCH_MAP}
            loopEnabled={false}
            loopRange={null}
            isPlaying={isPlaying}
            showTopMeta={false}
            autoScrollMode="none"
            onLoopRangeChange={NOOP_LOOP_CHANGE}
            onJumpToPos={onJumpToPos}
          />
        </div>

        {nextLineBars.length > 0 && (
          <div className={`${styles.lineCard} ${styles.lineCardNext}`}>
            <div className={styles.lineCardHeader}>
              <span className={styles.lineTagNext}>
                Next Line{nextSection ? ` · ${nextSection}` : ''}
              </span>
              <span className={styles.lineRangeMeta}>
                Line {displayedLineIdx + 2}/{totalLines} · {formatLineBarRange(nextLineBars)}
              </span>
            </div>
            <TabSheetView
              bars={nextLineBars}
              bpm={tab.bpm}
              tuning={tab.tuning}
              activeCursor={null}
              matchMap={EMPTY_MATCH_MAP}
              loopEnabled={false}
              loopRange={null}
              isPlaying={false}
              showTopMeta={false}
              autoScrollMode="none"
              onLoopRangeChange={NOOP_LOOP_CHANGE}
              onJumpToPos={onJumpToPos}
            />
          </div>
        )}
      </div>

      <div className={styles.hintFooter}>
        <span>
          Visual follow-along only (no synthetic guitar audio) — click any bar or note to seek the
          song.
        </span>
        <div className={styles.linePager}>
          <button
            type="button"
            className={styles.nudgeBtn}
            disabled={displayedLineIdx <= 0}
            onClick={() => onManualLineChange(Math.max(0, displayedLineIdx - 1))}
          >
            Prev Line
          </button>
          <span className={styles.lineRangeMeta}>
            Line {displayedLineIdx + 1} / {totalLines}
          </span>
          <button
            type="button"
            className={styles.nudgeBtn}
            disabled={displayedLineIdx >= totalLines - 1}
            onClick={() => onManualLineChange(Math.min(totalLines - 1, displayedLineIdx + 1))}
          >
            Next Line
          </button>
        </div>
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
}: SyncedTabPreviewProps) {
  const selectId = useId();
  const [syncResult, setSyncResult] = useState<TabSyncResult | null>(null);
  const [syncedForKey, setSyncedForKey] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [userOffsetSec, setUserOffsetSec] = useState(0);
  const [viewMode, setViewMode] = useState<'two-line' | 'full'>('two-line');
  const [manualLineIdx, setManualLineIdx] = useState(0);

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
          <h2 className={styles.heading}>Synced Tablature Preview</h2>
          {isPendingSync ? (
            <Badge tone="info">Syncing with guitar stem…</Badge>
          ) : activeSync ? (
            <Badge tone="success">
              Synced · {confidencePct}% match ({activeSync.stem_used})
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
            icon={viewMode === 'full' ? 'view_agenda' : 'unfold_more'}
            onClick={() => setViewMode((prev) => (prev === 'two-line' ? 'full' : 'two-line'))}
          >
            {viewMode === 'full' ? '2-Line Follow' : 'Full Sheet'}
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
            aria-label="Close Synced Tablature Preview"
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
              setManualLineIdx(0);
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
          viewMode={viewMode}
          manualLineIdx={manualLineIdx}
          onManualLineChange={setManualLineIdx}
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
