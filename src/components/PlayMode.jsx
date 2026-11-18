import { Routes, Route, Navigate } from 'react-router-dom';
import Visualizer from './Visualizer';
import InfiniteTab from './InfiniteTab';
import styles from './PlayMode.module.css';

const PlayMode = () => (
  <div className={styles.playMode}>
    <Routes>
      <Route path="visualizer" element={<Visualizer />} />
      <Route path="tab" element={<InfiniteTab />} />
      <Route path="*" element={<Navigate to="visualizer" replace />} />
    </Routes>
  </div>
);

export default PlayMode;
