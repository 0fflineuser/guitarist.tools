import { useId } from 'react';
import {
  DEFAULT_RECORDER_SPLIT_RATIO,
  MAX_RECORDER_SPLIT_RATIO,
  MIN_RECORDER_SPLIT_RATIO,
} from '../../domain/trackStudioPrefs';
import { usePractice } from '../../state/store';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import styles from '../../pages/SettingsPage.module.css';

export function TrackStudioSettingsCard() {
  const { data, setCountInEnabled, updateTrackStudioPrefs, clearTrackMixPresets } = usePractice();
  const prefs = data.trackStudio;
  const guitarGainId = useId();
  const backingGainId = useId();
  const metronomeVolId = useId();
  const splitRatioId = useId();

  const savedTrackCount = Object.keys(prefs.trackMixByJobId).length;
  const videoPct = Math.round(prefs.recorderSplitRatio * 100);
  const songPct = 100 - videoPct;

  return (
    <Card className={styles.section}>
      <div className={styles.rowBetween}>
        <div>
          <h2 className={styles.sectionTitle}>Playback, Count-In &amp; Songs Studio</h2>
          <p className={styles.sectionSub}>
            Global defaults for count-in, recording mix loudness, video split ratio, and remembered
            per-song stem &amp; song volume sliders.
          </p>
        </div>

        <SegmentedControl<'on' | 'off'>
          ariaLabel="Global count-in preference"
          value={prefs.countInEnabled ? 'on' : 'off'}
          onChange={(val) => setCountInEnabled(val === 'on')}
          options={[
            { value: 'on', label: 'Count-In On' },
            { value: 'off', label: 'Count-In Off' },
          ]}
        />
      </div>

      <div className={styles.audioGrid}>
        <label htmlFor={guitarGainId} className={styles.audioField}>
          <span>
            Recorded Guitar Loudness:{' '}
            <strong className="mono-tabular">{Math.round(prefs.recordedGuitarGain * 100)}%</strong>
          </span>
          <input
            id={guitarGainId}
            type="range"
            min={0}
            max={1.5}
            step={0.02}
            value={prefs.recordedGuitarGain}
            aria-valuetext={`${Math.round(prefs.recordedGuitarGain * 100)} percent`}
            onChange={(e) => updateTrackStudioPrefs({ recordedGuitarGain: Number(e.target.value) })}
          />
        </label>

        <label htmlFor={backingGainId} className={styles.audioField}>
          <span>
            Recorded Track Loudness:{' '}
            <strong className="mono-tabular">{Math.round(prefs.recordedBackingGain * 100)}%</strong>
          </span>
          <input
            id={backingGainId}
            type="range"
            min={0}
            max={1.5}
            step={0.02}
            value={prefs.recordedBackingGain}
            aria-valuetext={`${Math.round(prefs.recordedBackingGain * 100)} percent`}
            onChange={(e) =>
              updateTrackStudioPrefs({ recordedBackingGain: Number(e.target.value) })
            }
          />
        </label>

        <label htmlFor={metronomeVolId} className={styles.audioField}>
          <span>
            Smart Metronome Volume:{' '}
            <strong className="mono-tabular">{Math.round(prefs.smartMetronomeVolume * 100)}%</strong>
          </span>
          <input
            id={metronomeVolId}
            type="range"
            min={0}
            max={2.0}
            step={0.05}
            value={prefs.smartMetronomeVolume}
            aria-valuetext={`${Math.round(prefs.smartMetronomeVolume * 100)} percent`}
            onChange={(e) =>
              updateTrackStudioPrefs({ smartMetronomeVolume: Number(e.target.value) })
            }
          />
        </label>

        <label htmlFor={splitRatioId} className={styles.audioField}>
          <span>
            Song / Video Split:{' '}
            <strong className="mono-tabular">
              {songPct}% / {videoPct}%
            </strong>
          </span>
          <input
            id={splitRatioId}
            type="range"
            min={MIN_RECORDER_SPLIT_RATIO}
            max={MAX_RECORDER_SPLIT_RATIO}
            step={0.01}
            value={prefs.recorderSplitRatio}
            aria-valuetext={`${songPct} percent song, ${videoPct} percent video`}
            onChange={(e) => updateTrackStudioPrefs({ recorderSplitRatio: Number(e.target.value) })}
          />
        </label>
      </div>

      <div className={styles.rowBetween}>
        <span className={styles.sectionSub}>
          Remembered per-track stem &amp; song volume mixes:{' '}
          <strong className="mono-tabular">{savedTrackCount}</strong>{' '}
          {savedTrackCount === 1 ? 'track' : 'tracks'}
        </span>

        <div className={styles.btnGroup}>
          {Math.abs(prefs.recorderSplitRatio - DEFAULT_RECORDER_SPLIT_RATIO) > 0.005 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                updateTrackStudioPrefs({ recorderSplitRatio: DEFAULT_RECORDER_SPLIT_RATIO })
              }
            >
              Reset Split (70 / 30)
            </Button>
          )}
          {savedTrackCount > 0 && (
            <Button variant="secondary" size="sm" onClick={clearTrackMixPresets}>
              Reset Saved Track Mixes
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
