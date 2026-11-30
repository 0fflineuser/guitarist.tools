import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { RhythmPatternId } from '../domain/rhythm';
import { EXERCISE_MAP } from '../data/exercises';
import { Card, SegmentedControl } from '../components/ui/Primitives';
import { RhythmSyncMonitor } from '../components/rhythm/RhythmSyncMonitor';
import { NativeCoreAudioSync } from '../components/rhythm/NativeCoreAudioSync';
import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import { CagedStepper } from '../components/fretboard/CagedStepper';
import { MetronomeDeck } from '../components/metronome/MetronomeDeck';
import { usePractice } from '../state/store';
import type { Subdivision } from '../domain/types';
import styles from './ExercisesPage.module.css';

type ExerciseTab = 'gallop-sync' | 'caged-scales';

function parsePatternParam(val: string | null): RhythmPatternId {
  if (val === 'reverse-gallop' || val === 'downpicking' || val === 'sixteenths') return val;
  return 'gallop';
}

export default function ExercisesPage() {
  const [searchParams] = useSearchParams();
  const { data, logBpm, rememberExerciseBpm, setMetronomeSound } = usePractice();

  const initialTab: ExerciseTab = searchParams.get('tab') === 'caged-scales' ? 'caged-scales' : 'gallop-sync';
  const initialPattern = parsePatternParam(searchParams.get('pattern'));

  const [activeTab, setActiveTab] = useState<ExerciseTab>(initialTab);
  const cagedWarmup = EXERCISE_MAP.get('warmup-caged-eminor')!;
  const [scaleBpm, setScaleBpm] = useState<number>(
    () => data.lastBpmByExercise[cagedWarmup.id] ?? cagedWarmup.defaultBpm,
  );
  const [scaleSub, setScaleSub] = useState<Subdivision>(cagedWarmup.subdivision);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>Interactive Practice Lab · Real-Time Feedback</span>
          <h1 className={styles.title}>Exercises</h1>
          <p className={styles.subtitle}>
            Select a focused drill to check your guitar audio synchronization directly against the metronome or step
            through all five CAGED shapes.
          </p>
        </div>

        <SegmentedControl<ExerciseTab>
          ariaLabel="Select interactive exercise"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { value: 'gallop-sync', label: 'Gallop & Rhythm Sync' },
            { value: 'caged-scales', label: 'CAGED Scale Drill' },
          ]}
        />
      </header>

      {activeTab === 'gallop-sync' ? (
        isTauriRuntime() ? (
          <NativeCoreAudioSync initialPatternId={initialPattern} />
        ) : (
          <RhythmSyncMonitor initialPatternId={initialPattern} />
        )
      ) : (
        <div className={styles.cagedStack}>
          <MetronomeDeck
            bpm={scaleBpm}
            subdivision={scaleSub}
            soundType={data.metronomeSound}
            onBpmChange={(next) => {
              setScaleBpm(next);
              rememberExerciseBpm(cagedWarmup.id, next);
            }}
            onSubdivisionChange={setScaleSub}
            onSoundChange={setMetronomeSound}
            onLogBpm={(loggedBpm, sub) => logBpm(cagedWarmup.id, loggedBpm, sub)}
            graduationBpm={cagedWarmup.graduationBpm}
          />
          {cagedWarmup.caged && (
            <Card>
              <CagedStepper config={cagedWarmup.caged} autoListen />
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
