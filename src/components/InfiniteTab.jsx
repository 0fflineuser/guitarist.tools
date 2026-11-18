import { useRef, useState } from 'react';
import TabDisplay from './TabDisplay';
import { getTabPosition } from '../utils/musicLogic';
import { useIsGuitarConnected, useNoteEvents } from '../audio/hooks';

let nextId = 0;

const InfiniteTab = () => {
  const isGuitarConnected = useIsGuitarConnected();
  const [notes, setNotes] = useState([]);
  const lastPositionRef = useRef(null);

  useNoteEvents(({ midiNote }) => {
    // Keep the hand near the previous note for a playable tab.
    const position = getTabPosition(midiNote, lastPositionRef.current);
    if (!position) return;
    lastPositionRef.current = position;
    setNotes((prev) => [...prev, { id: nextId++, midiNote, ...position }]);
  }, isGuitarConnected);

  const clear = () => {
    lastPositionRef.current = null;
    setNotes([]);
  };

  return <TabDisplay notes={notes} onClear={clear} isConnected={isGuitarConnected} />;
};

export default InfiniteTab;
