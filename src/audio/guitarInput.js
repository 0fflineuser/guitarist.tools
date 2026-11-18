import { PitchDetector } from 'pitchy';
import { getSharedAudioContext } from '../utils/audioContext';
import { readStorage, writeStorage } from '../utils/storage';

/**
 * Guitar input engine.
 *
 * Owns the microphone stream, pitch detection and onset detection outside of
 * React. Components read the low-frequency state (connection status, current
 * pitch) via `useSyncExternalStore` and subscribe to high-frequency events
 * (notes, attacks, raw audio frames) via listeners, so the React tree is not
 * re-rendered on every animation frame.
 */

const KEYS = {
  autoConnect: 'fretmaster_auto_connect',
  deviceId: 'fretmaster_device_id',
  deviceLabel: 'fretmaster_device_label',
  monitoring: 'gt_input_monitoring',
  noiseGate: 'gt_input_noise_gate',
};

// A pitch must be stable for this many frames before it counts as a note.
const STABLE_FRAMES = 2;
// After this many frames without pitch, the next note counts as a fresh onset.
const SILENCE_FRAMES = 3;
// An attack within this window before a note stabilises means the note was picked.
const PICK_WINDOW_SEC = 0.13;
// Minimum gap between a note and a new attack for the same pitch to count as re-picked.
const REARTICULATION_GAP_SEC = 0.08;
// Debounce between successive attacks (fast picking still fits).
const ATTACK_DEBOUNCE_SEC = 0.035;
const MIN_CLARITY = 0.75;

let state = {
  status: 'idle', // 'idle' | 'connecting' | 'connected' | 'error'
  error: null,
  devices: [],
  selectedDeviceId: readStorage(KEYS.deviceId, '') || '',
  // Off by default: monitoring a laptop mic through laptop speakers causes feedback.
  monitoring: readStorage(KEYS.monitoring, false) === true,
  noiseGate: Number(readStorage(KEYS.noiseGate, 0.02)) || 0.02,
  pitch: null, // { midiNote, frequency, cents }
};

const stateListeners = new Set();
const noteListeners = new Set();
const attackListeners = new Set();
const frameListeners = new Set();

function setState(patch) {
  state = { ...state, ...patch };
  stateListeners.forEach((l) => l());
}

let stream = null;
let sourceNode = null;
let analyserNode = null;
let monitorGainNode = null;
let rafId = null;
let initialised = false;

function freqToPitch(frequency) {
  const midiNote = Math.round(69 + 12 * Math.log2(frequency / 440));
  const exactFreq = 440 * Math.pow(2, (midiNote - 69) / 12);
  const cents = 1200 * Math.log2(frequency / exactFreq);
  return { midiNote, frequency, cents };
}

function errorMessage(err) {
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'Audio input is not supported in this browser.';
  }
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access was blocked. Allow it in your browser settings and try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No audio input device was found. Plug in your interface and try again.';
    case 'NotReadableError':
      return 'The audio device is busy or unavailable.';
    default:
      return 'Could not connect to the audio input.';
  }
}

async function refreshDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  const inputs = all.filter((d) => d.kind === 'audioinput');
  setState({ devices: inputs });
  return inputs;
}

function cleanLabel(label = '') {
  return label.replace(/default\s*-\s*/gi, '').replace(/default/gi, '').trim().toLowerCase();
}

// Device IDs can change between sessions, so fall back to matching by label.
function findStoredDevice(inputs) {
  const storedId = readStorage(KEYS.deviceId, '');
  const byId = inputs.find((d) => d.deviceId === storedId);
  if (byId) return byId;

  const storedLabel = cleanLabel(readStorage(KEYS.deviceLabel, '') || '');
  if (!storedLabel) return null;
  return (
    inputs.find((d) => cleanLabel(d.label) === storedLabel) ||
    inputs.find((d) => {
      const label = cleanLabel(d.label);
      return label && (label.includes(storedLabel) || storedLabel.includes(label));
    }) ||
    null
  );
}

function runAnalysisLoop(audioContext) {
  const detector = PitchDetector.forFloat32Array(analyserNode.fftSize);
  const timeData = new Float32Array(detector.inputLength);
  const freqData = new Uint8Array(analyserNode.frequencyBinCount);

  let prevRms = 0;
  let lastAttackTime = -Infinity;
  // Note onset tracking
  let candidate = null;
  let candidateFrames = 0;
  let silentFrames = SILENCE_FRAMES;
  let lastNote = null;
  let lastNoteTime = -Infinity;
  let afterSilence = true;

  const tick = () => {
    rafId = requestAnimationFrame(tick);
    if (!analyserNode) return;

    analyserNode.getFloatTimeDomainData(timeData);

    let sumSquares = 0;
    for (let i = 0; i < timeData.length; i++) sumSquares += timeData[i] * timeData[i];
    const rms = Math.sqrt(sumSquares / timeData.length);
    const now = audioContext.currentTime;
    const gate = state.noiseGate;

    if (frameListeners.size > 0) {
      analyserNode.getByteFrequencyData(freqData);
      // The buffer is reused between frames: listeners must read it synchronously.
      frameListeners.forEach((l) => l(freqData, rms));
    }

    let pitch = null;
    if (rms > gate) {
      // Attack: sharp rise in volume.
      if (rms > prevRms * 1.5 && rms > gate + 0.01 && now - lastAttackTime > ATTACK_DEBOUNCE_SEC) {
        lastAttackTime = now;
        attackListeners.forEach((l) => l(now));
      }

      const [frequency, clarity] = detector.findPitch(timeData, audioContext.sampleRate);
      // A moderate clarity threshold still lets the dominant note of a chord through.
      if (clarity > MIN_CLARITY && frequency > 50 && frequency < 2000) {
        pitch = freqToPitch(frequency);
      }
    }
    prevRms = rms;

    // Publish pitch; skip the update when silence continues.
    if (pitch || state.pitch) setState({ pitch });

    // Note onsets
    if (pitch) {
      silentFrames = 0;
      if (pitch.midiNote === candidate) {
        candidateFrames++;
      } else {
        candidate = pitch.midiNote;
        candidateFrames = 1;
      }

      if (candidateFrames >= STABLE_FRAMES) {
        const repicked = lastAttackTime > lastNoteTime + REARTICULATION_GAP_SEC;
        if (candidate !== lastNote || afterSilence || repicked) {
          const event = {
            midiNote: candidate,
            time: now,
            picked: now - lastAttackTime < PICK_WINDOW_SEC,
            previousMidiNote: afterSilence ? null : lastNote,
          };
          lastNote = candidate;
          lastNoteTime = now;
          afterSilence = false;
          noteListeners.forEach((l) => l(event));
        }
      }
    } else {
      silentFrames++;
      if (silentFrames >= SILENCE_FRAMES) {
        candidate = null;
        candidateFrames = 0;
        afterSilence = true;
      }
    }
  };

  tick();
}

function teardown() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  sourceNode?.disconnect();
  sourceNode = null;
  monitorGainNode?.disconnect();
  monitorGainNode = null;
  analyserNode = null;
}

async function connect(deviceId = state.selectedDeviceId) {
  if (state.status === 'connecting') return;
  // iOS Safari requires resuming inside the user gesture, before any await.
  const audioContext = getSharedAudioContext();
  if (audioContext.state === 'suspended') audioContext.resume();

  teardown();
  setState({ status: 'connecting', error: null });

  const constraints = (id, mode) => ({
    audio: {
      ...(id ? { deviceId: { [mode]: id } } : {}),
      echoCancellation: false,
      autoGainControl: false,
      noiseSuppression: false,
    },
  });

  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints(deviceId, 'exact'));
    } catch (err) {
      if (!deviceId || err?.name === 'NotAllowedError') throw err;
      // The stored device may be gone; fall back to the closest match.
      stream = await navigator.mediaDevices.getUserMedia(constraints(deviceId, 'ideal'));
    }

    const inputs = await refreshDevices();
    const settings = stream.getAudioTracks()[0]?.getSettings() || {};
    const activeId = settings.deviceId || deviceId || inputs[0]?.deviceId || '';
    const activeLabel = inputs.find((d) => d.deviceId === activeId)?.label;

    analyserNode = audioContext.createAnalyser();
    analyserNode.fftSize = 2048;

    monitorGainNode = audioContext.createGain();
    monitorGainNode.gain.value = state.monitoring ? 1 : 0;
    monitorGainNode.connect(audioContext.destination);

    sourceNode = audioContext.createMediaStreamSource(stream);
    sourceNode.connect(analyserNode);
    sourceNode.connect(monitorGainNode);

    writeStorage(KEYS.autoConnect, true);
    if (activeId) writeStorage(KEYS.deviceId, activeId);
    if (activeLabel) writeStorage(KEYS.deviceLabel, activeLabel);

    setState({ status: 'connected', selectedDeviceId: activeId });
    runAnalysisLoop(audioContext);
  } catch (err) {
    console.error('Error starting audio input:', err);
    teardown();
    setState({ status: 'error', error: errorMessage(err), pitch: null });
  }
}

function disconnect() {
  teardown();
  writeStorage(KEYS.autoConnect, false);
  setState({ status: 'idle', pitch: null, error: null });
}

function setMonitoring(monitoring) {
  writeStorage(KEYS.monitoring, monitoring);
  setState({ monitoring });
  if (monitorGainNode) {
    const ctx = getSharedAudioContext();
    monitorGainNode.gain.setTargetAtTime(monitoring ? 1 : 0, ctx.currentTime, 0.05);
  }
}

function setNoiseGate(noiseGate) {
  writeStorage(KEYS.noiseGate, noiseGate);
  setState({ noiseGate });
}

function selectDevice(deviceId) {
  setState({ selectedDeviceId: deviceId });
  if (state.status === 'connected') connect(deviceId);
}

/**
 * One-time setup: resumes the audio context on the first user interaction and
 * reconnects automatically if the user was connected last time.
 */
async function init() {
  if (initialised) return;
  initialised = true;

  const resume = () => {
    const ctx = getSharedAudioContext();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    ['pointerdown', 'keydown', 'touchstart'].forEach((e) => window.removeEventListener(e, resume, true));
  };
  ['pointerdown', 'keydown', 'touchstart'].forEach((e) => window.addEventListener(e, resume, true));

  navigator.mediaDevices?.addEventListener?.('devicechange', () => {
    refreshDevices().catch(() => {});
  });

  try {
    const inputs = await refreshDevices();
    const stored = findStoredDevice(inputs);
    if (stored?.deviceId) setState({ selectedDeviceId: stored.deviceId });
    if (readStorage(KEYS.autoConnect, false) === true) {
      await connect(stored?.deviceId || state.selectedDeviceId);
    }
  } catch (err) {
    console.error('Error initialising audio input:', err);
  }
}

const subscribe = (set) => (listener) => {
  set.add(listener);
  return () => set.delete(listener);
};

export const guitarInput = {
  init,
  connect,
  disconnect,
  selectDevice,
  setMonitoring,
  setNoiseGate,
  getState: () => state,
  subscribe: subscribe(stateListeners),
  /** Fires once per note onset: `{ midiNote, time, picked, previousMidiNote }`. */
  onNote: subscribe(noteListeners),
  /** Fires on each picking transient with the AudioContext time. */
  onAttack: subscribe(attackListeners),
  /** Fires every analysis frame with `(frequencyData, rms)`. */
  onFrame: subscribe(frameListeners),
};
