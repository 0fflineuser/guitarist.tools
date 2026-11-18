import { useEffect, useRef, useSyncExternalStore } from 'react';
import { guitarInput } from './guitarInput';

export function useGuitarInput(selector) {
  return useSyncExternalStore(guitarInput.subscribe, () => selector(guitarInput.getState()));
}

export const useIsGuitarConnected = () => useGuitarInput((s) => s.status === 'connected');

/** Full pitch data; changes every frame while a note sounds. Use sparingly. */
export const usePitch = () => useGuitarInput((s) => s.pitch);

/** Only the detected MIDI note; re-renders when the note changes, not on every frame. */
export const useLiveMidi = () => useGuitarInput((s) => (s.pitch ? s.pitch.midiNote : null));

function useInputEvent(subscribeFn, callback, enabled) {
  const callbackRef = useRef(callback);
  useEffect(() => {
    callbackRef.current = callback;
  });
  useEffect(() => {
    if (!enabled) return undefined;
    return subscribeFn((...args) => callbackRef.current(...args));
  }, [subscribeFn, enabled]);
}

export const useNoteEvents = (callback, enabled = true) => useInputEvent(guitarInput.onNote, callback, enabled);
export const useAttackEvents = (callback, enabled = true) => useInputEvent(guitarInput.onAttack, callback, enabled);
export const useAudioFrames = (callback, enabled = true) => useInputEvent(guitarInput.onFrame, callback, enabled);
