import { useState } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import {
  resolveBlockWidget,
  widgetToCagedConfig,
  type CagedWidgetConfig,
  type ExerciseWidgetConfig,
} from '../../domain/routineWidgets';
import type { Subdivision, WorkoutBlock } from '../../domain/types';
import { usePractice } from '../../state/store';
import { BendingDrill } from '../bending/BendingDrill';
import { CagedStepper } from '../fretboard/CagedStepper';
import { LegatoDrill } from '../legato/LegatoDrill';
import { MetronomeDeck } from '../metronome/MetronomeDeck';
import { NativeCoreAudioSync } from '../rhythm/NativeCoreAudioSync';
import { RhythmSyncMonitor } from '../rhythm/RhythmSyncMonitor';
import { Card } from '../ui/Primitives';
import { SessionSongWidget } from './SessionSongWidget';

interface SessionWidgetHostProps {
  readonly block: WorkoutBlock;
}

function CagedSessionWidget({
  block,
  widget,
}: {
  readonly block: WorkoutBlock;
  readonly widget: CagedWidgetConfig;
}) {
  const {
    data,
    logBpm,
    rememberExerciseBpm,
    rememberExerciseSubdivision,
    setMetronomeSound,
  } = usePractice();
  const [bpm, setBpm] = useState<number>(
    () => data.lastBpmByExercise[block.exerciseId] ?? block.defaultBpm,
  );
  const [subdivision, setSubdivision] = useState<Subdivision>(
    () => data.lastSubdivisionByExercise[block.exerciseId] ?? data.metronomeSubdivision ?? block.subdivision,
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      <MetronomeDeck
        bpm={bpm}
        subdivision={subdivision}
        beatsPerBar={block.beatsPerBar}
        soundType={data.metronomeSound}
        onBpmChange={(next) => {
          setBpm(next);
          rememberExerciseBpm(block.exerciseId, next);
        }}
        onSubdivisionChange={(next) => {
          setSubdivision(next);
          rememberExerciseSubdivision(block.exerciseId, next);
        }}
        onSoundChange={setMetronomeSound}
        onLogBpm={(loggedBpm, sub) => logBpm(block.exerciseId, loggedBpm, sub)}
        graduationBpm={block.graduationBpm}
      />
      <Card>
        <CagedStepper
          key={`${block.id}-${widget.drillMode ?? 'shapes'}-${widget.keyIndex ?? 4}-${widget.scaleType ?? 'minor-pentatonic'}`}
          config={widgetToCagedConfig(widget, block.caged)}
          initialDrillMode={widget.drillMode ?? 'shapes'}
          autoListen
        />
      </Card>
    </div>
  );
}

/**
 * Single reusable widget renderer for `SessionPage`.
 * Delegates directly to the app's canonical widget components with zero duplication.
 */
export function SessionWidgetHost({ block }: SessionWidgetHostProps) {
  const widget: ExerciseWidgetConfig = resolveBlockWidget(block);
  const { isDesktopApp } = getRuntimeCapabilities();

  switch (widget.type) {
    case 'gallop':
      return isDesktopApp ? (
        <NativeCoreAudioSync
          key={`${block.id}-${widget.patternId}-${widget.bpm ?? block.defaultBpm}`}
          initialPatternId={widget.patternId}
          initialBpm={widget.bpm ?? block.defaultBpm}
        />
      ) : (
        <RhythmSyncMonitor
          key={`${block.id}-${widget.patternId}-${widget.bpm ?? block.defaultBpm}`}
          initialPatternId={widget.patternId}
          initialBpm={widget.bpm ?? block.defaultBpm}
        />
      );

    case 'bending':
      return (
        <BendingDrill
          key={`${block.id}-${widget.mode ?? 'regular'}-${widget.intervalId ?? 'full'}-${widget.orderMode ?? 'random'}-${widget.startMidi ?? 'any'}-${widget.endMidi ?? 'any'}`}
          initialMode={widget.mode}
          initialIntervalId={widget.intervalId}
          initialStringFilter={widget.stringFilter}
          initialPrecision={widget.precision}
          initialOrderMode={widget.orderMode}
          initialStartMidi={widget.startMidi}
          initialEndMidi={widget.endMidi}
        />
      );

    case 'legato':
      return (
        <LegatoDrill
          key={`${block.id}-${widget.drillId ?? 'hammer-climb'}-${widget.baseFret ?? 7}`}
          initialDrillId={widget.drillId}
          initialBaseFret={widget.baseFret}
          initialStringIndex={widget.stringIndex}
        />
      );

    case 'caged':
      return <CagedSessionWidget key={block.id} block={block} widget={widget} />;

    case 'song':
      return <SessionSongWidget key={block.id} widget={widget} />;

    case 'timer':
      return null;
  }
}
