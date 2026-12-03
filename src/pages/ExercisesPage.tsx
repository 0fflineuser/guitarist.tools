import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { BendingDrill } from '../components/bending/BendingDrill';
import { OpenChordProgressionsDrill } from '../components/chords/OpenChordProgressionsDrill';
import { CagedStepper, type CagedDrillMode } from '../components/fretboard/CagedStepper';
import { LegatoDrill } from '../components/legato/LegatoDrill';
import { MetronomeDeck } from '../components/metronome/MetronomeDeck';
import { NativeCoreAudioSync } from '../components/rhythm/NativeCoreAudioSync';
import { CallResponseDrill } from '../components/rhythm/CallResponseDrill';
import { RhythmSyncMonitor } from '../components/rhythm/RhythmSyncMonitor';
import { Card } from '../components/ui/Primitives';
import { Tabs } from '../components/ui/Tabs';
import { EXERCISE_MAP } from '../data/exercises';
import {
  INTERACTIVE_EXERCISES,
  parseExerciseTabParam,
  parseRhythmPatternParam,
  type ExerciseTabId,
} from '../domain/exercisesCatalog';
import type { Subdivision } from '../domain/types';
import { usePractice } from '../state/store';
import styles from './ExercisesPage.module.css';

interface CagedExercisePanelProps {
  readonly drillMode: CagedDrillMode;
}

function CagedExercisePanel({ drillMode }: CagedExercisePanelProps) {
  const {
    data,
    logBpm,
    rememberExerciseBpm,
    rememberExerciseSubdivision,
    setMetronomeSound,
  } = usePractice();
  const cagedWarmup = EXERCISE_MAP.get('warmup-caged-eminor');
  const defaultBpm = cagedWarmup?.defaultBpm ?? 210;
  const exerciseId = cagedWarmup?.id ?? 'warmup-caged-eminor';
  const savedCaged = data.exercisePrefs.caged;

  const [bpm, setBpm] = useState<number>(() => data.lastBpmByExercise[exerciseId] ?? defaultBpm);
  const [subdivision, setSubdivision] = useState<Subdivision>(
    () => data.lastSubdivisionByExercise[exerciseId] ?? data.metronomeSubdivision ?? cagedWarmup?.subdivision ?? 1,
  );

  const mergedCagedConfig = cagedWarmup?.caged
    ? {
        ...cagedWarmup.caged,
        keyIndex: savedCaged.keyIndex,
        scaleType: savedCaged.scaleType,
        showPentatonic: savedCaged.showPentatonic,
        showChord: savedCaged.showChord,
        showBluesNote: savedCaged.showBluesNote,
      }
    : null;

  return (
    <div className={styles.cagedStack}>
      <MetronomeDeck
        bpm={bpm}
        subdivision={subdivision}
        soundType={data.metronomeSound}
        onBpmChange={(next) => {
          setBpm(next);
          rememberExerciseBpm(exerciseId, next);
        }}
        onSubdivisionChange={(next) => {
          setSubdivision(next);
          rememberExerciseSubdivision(exerciseId, next);
        }}
        onSoundChange={setMetronomeSound}
        onLogBpm={(loggedBpm, sub) => logBpm(exerciseId, loggedBpm, sub)}
        graduationBpm={cagedWarmup?.graduationBpm}
      />
      {mergedCagedConfig && (
        <Card>
          <CagedStepper
            key={drillMode}
            config={mergedCagedConfig}
            initialDrillMode={drillMode}
            hideModeSwitch
            autoListen
          />
        </Card>
      )}
    </div>
  );
}

/**
 * Standalone interactive Exercises hub under Practice, letting players jump straight into any
 * real-time drill without building a routine first.
 */
export default function ExercisesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { isDesktopApp } = getRuntimeCapabilities();

  const activeTab = parseExerciseTabParam(searchParams.get('tab'));
  const rawPatternParam = searchParams.get('pattern');
  const initialPattern = rawPatternParam ? parseRhythmPatternParam(rawPatternParam) : undefined;

  const handleTabChange = (nextTab: ExerciseTabId) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', nextTab);
        if (nextTab !== 'gallop-sync') {
          next.delete('pattern');
        }
        return next;
      },
      { replace: true },
    );
  };

  const renderExercisePanel: Readonly<Record<ExerciseTabId, () => ReactNode>> = {
    'gallop-sync': () =>
      isDesktopApp ? (
        <NativeCoreAudioSync initialPatternId={initialPattern} />
      ) : (
        <RhythmSyncMonitor initialPatternId={initialPattern} />
      ),
    'call-response': () => <CallResponseDrill />,
    'open-chords': () => <OpenChordProgressionsDrill />,
    bending: () => <BendingDrill />,
    legato: () => <LegatoDrill />,
    'caged-shapes': () => <CagedExercisePanel drillMode="shapes" />,
    'scale-heatmap': () => <CagedExercisePanel drillMode="heatmap" />,
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <span className={styles.kicker}>Interactive Practice Lab · Real-Time Feedback</span>
        <h1 className={styles.title}>Exercises</h1>
        <p className={styles.subtitle}>
          {isDesktopApp
            ? 'Jump straight into any low-latency drill without building a routine — picking sync, bend intonation, legato control, CAGED shapes, and live scale heatmaps.'
            : 'Jump straight into any real-time microphone drill without building a routine — picking sync, bend intonation, legato control, CAGED shapes, and live scale heatmaps.'}
        </p>
      </header>

      <Tabs
        ariaLabel="Practice exercises"
        tabs={INTERACTIVE_EXERCISES}
        activeTab={activeTab}
        onChange={handleTabChange}
        activationMode="manual"
      >
        {renderExercisePanel[activeTab]()}
      </Tabs>
    </div>
  );
}
