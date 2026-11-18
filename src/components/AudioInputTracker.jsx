import { useRef } from 'react';
import { guitarInput } from '../audio/guitarInput';
import { useAudioFrames, useGuitarInput } from '../audio/hooks';
import Toggle from './shared/Toggle';
import styles from './AudioInputTracker.module.css';

const GATE_MAX = 0.1;
// Map RMS to a 0–100% meter on a rough log scale so quiet signals are still visible.
const levelToPercent = (rms) => Math.max(0, Math.min(100, (Math.log10(Math.max(rms, 1e-4)) + 4) * 25));

/** Device picker, connection button, input meter and input options. */
const AudioInputTracker = ({ active }) => {
  const status = useGuitarInput((s) => s.status);
  const error = useGuitarInput((s) => s.error);
  const devices = useGuitarInput((s) => s.devices);
  const selectedDeviceId = useGuitarInput((s) => s.selectedDeviceId);
  const monitoring = useGuitarInput((s) => s.monitoring);
  const noiseGate = useGuitarInput((s) => s.noiseGate);

  const meterRef = useRef(null);
  const isConnected = status === 'connected';
  const hasLabels = devices.some((d) => d.label);

  // Update the meter directly to avoid re-rendering on every frame.
  useAudioFrames((_, rms) => {
    const el = meterRef.current;
    if (!el) return;
    el.style.width = `${levelToPercent(rms)}%`;
    el.dataset.open = rms > guitarInput.getState().noiseGate ? 'true' : 'false';
  }, active && isConnected);

  return (
    <div className={styles.audioTrackerControls}>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>Input device</span>
        <select
          value={hasLabels ? selectedDeviceId : ''}
          onChange={(e) => guitarInput.selectDevice(e.target.value)}
          className={styles.deviceSelect}
          disabled={status === 'connecting'}
        >
          {!hasLabels ? (
            <option value="">Default microphone</option>
          ) : (
            devices.map((device, i) => (
              <option key={device.deviceId || i} value={device.deviceId}>
                {device.label || `Input ${i + 1}`}
              </option>
            ))
          )}
        </select>
      </label>

      {isConnected ? (
        <button onClick={guitarInput.disconnect} className={`${styles.trackingBtn} ${styles.stop}`}>
          Disconnect
        </button>
      ) : (
        <button
          onClick={() => guitarInput.connect()}
          className={`${styles.trackingBtn} ${styles.start}`}
          disabled={status === 'connecting'}
        >
          {status === 'connecting' ? 'Connecting…' : 'Connect'}
        </button>
      )}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {isConnected && (
        <div className={styles.field}>
          <span className={styles.fieldLabel}>Input level</span>
          <div className={styles.meter}>
            <div ref={meterRef} className={styles.meterFill} />
            <div className={styles.gateMarker} style={{ left: `${levelToPercent(noiseGate)}%` }} title="Noise gate" />
          </div>
        </div>
      )}

      <div className={styles.field}>
        <div className={styles.rowBetween}>
          <span className={styles.fieldLabel}>Noise gate</span>
          <span className={styles.value}>{Math.round(noiseGate * 1000)}</span>
        </div>
        <input
          type="range"
          min="0.001"
          max={GATE_MAX}
          step="0.001"
          value={noiseGate}
          onChange={(e) => guitarInput.setNoiseGate(parseFloat(e.target.value))}
          className={styles.range}
          aria-label="Noise gate"
        />
        <span className={styles.help}>Raise it if hum or room noise registers as notes.</span>
      </div>

      <Toggle
        id="monitor-toggle"
        checked={monitoring}
        onChange={guitarInput.setMonitoring}
        label="Hear input through speakers"
      />
      {monitoring && <span className={styles.help}>Use headphones with a built-in mic to avoid feedback.</span>}
    </div>
  );
};

export default AudioInputTracker;
