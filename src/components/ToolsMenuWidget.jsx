import { useCallback, useEffect, useState } from 'react';
import MetronomeWidget from './MetronomeWidget';
import TunerPanel from './TunerPanel';
import AudioInputTracker from './AudioInputTracker';
import { useGuitarInput } from '../audio/hooks';
import styles from './ToolsMenuWidget.module.css';

const TOOLS = [
  { id: 'connect', icon: 'cable', label: 'Connect Guitar' },
  { id: 'tuner', icon: 'tune', label: 'Tuner' },
  { id: 'metronome', icon: 'timer', label: 'Metronome' },
];

const ToolsMenuWidget = () => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [activeTool, setActiveTool] = useState(null); // 'connect' | 'tuner' | 'metronome' | null
  const [isMetronomePlaying, setIsMetronomePlaying] = useState(false);
  const status = useGuitarInput((s) => s.status);
  const isConnected = status === 'connected';

  const closeAll = useCallback(() => {
    setIsMenuOpen(false);
    setActiveTool(null);
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') closeAll();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeAll]);

  const toggleMenu = () => {
    if (activeTool) {
      closeAll();
    } else {
      setIsMenuOpen((open) => !open);
    }
  };

  const openTool = (tool) => {
    setActiveTool((current) => (current === tool ? null : tool));
    setIsMenuOpen(false);
  };

  const isExpanded = isMenuOpen || activeTool !== null;
  const statusLabel = [isConnected && 'guitar connected', isMetronomePlaying && 'metronome running']
    .filter(Boolean)
    .join(', ');

  return (
    <div className={styles.toolsWidgetContainer}>
      {activeTool === 'connect' && (
        <div className={`${styles.panel} glass-panel fade-in`} role="dialog" aria-label="Connect guitar">
          <div className={styles.panelHeader}>
            <h3>Connect Guitar</h3>
            <button onClick={closeAll} className="icon-button" aria-label="Close" title="Close">
              <span className="material-symbols-outlined">close</span>
            </button>
          </div>
          <p className={styles.panelIntro}>
            Plug in an audio interface (or use your mic) to enable the tuner, note detection and timing feedback.
          </p>
          <AudioInputTracker active />
        </div>
      )}

      {activeTool === 'tuner' && <TunerPanel onClose={closeAll} onRequestConnect={() => openTool('connect')} />}

      <MetronomeWidget isOpen={activeTool === 'metronome'} onClose={closeAll} onPlayingChange={setIsMetronomePlaying} />

      <div className={`${styles.toolsMenu} ${isMenuOpen ? styles.open : ''}`} id="tools-menu" aria-hidden={!isMenuOpen}>
        {TOOLS.map((tool) => (
          <button
            key={tool.id}
            className={styles.toolBtn}
            onClick={() => openTool(tool.id)}
            tabIndex={isMenuOpen ? 0 : -1}
          >
            <span className={`material-symbols-outlined ${styles.materialIcon}`}>{tool.icon}</span>
            <span>{tool.id === 'connect' && isConnected ? 'Guitar Connected' : tool.label}</span>
            {tool.id === 'connect' && isConnected && <span className={styles.statusDot} aria-hidden="true" />}
            {tool.id === 'metronome' && isMetronomePlaying && <span className={styles.statusDotPulse} aria-hidden="true" />}
          </button>
        ))}
      </div>

      <button
        className={`${styles.toolsToggleBtn} ${isExpanded ? styles.active : ''} ${isMetronomePlaying ? styles.ticking : ''}`}
        onClick={toggleMenu}
        aria-expanded={isExpanded}
        aria-controls="tools-menu"
        aria-label={`Tools${statusLabel ? ` (${statusLabel})` : ''}`}
        title="Tools: connect guitar, tuner, metronome"
      >
        <span className={`material-symbols-outlined ${styles.fabIcon}`}>add</span>
        {isConnected && <span className={styles.fabBadge} aria-hidden="true" />}
      </button>
    </div>
  );
};

export default ToolsMenuWidget;
