import { useState } from 'react';
import { YOUTUBE_VIDEO_ID, YOUTUBE_VIDEO_URL } from './landingContent';
import styles from '../LandingPage.module.css';

/**
 * Click-to-play YouTube demo embed facade so the landing page loads instantly
 * with zero third-party iframe overhead until the visitor plays the video.
 */
export function YouTubeDemoCard() {
  const [isPlaying, setIsPlaying] = useState(false);
  const [thumbSrc, setThumbSrc] = useState(
    `https://i.ytimg.com/vi/${YOUTUBE_VIDEO_ID}/maxresdefault.jpg`,
  );

  return (
    <div className={styles.videoCard}>
      <div className={styles.videoFrame}>
        {isPlaying ? (
          <iframe
            className={styles.videoIframe}
            src={`https://www.youtube-nocookie.com/embed/${YOUTUBE_VIDEO_ID}?autoplay=1&rel=0`}
            title="guitarist.tools walkthrough video"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
          />
        ) : (
          <button
            type="button"
            className={styles.videoPosterBtn}
            onClick={() => setIsPlaying(true)}
            aria-label="Play guitarist.tools demo video on YouTube"
          >
            <img
              src={thumbSrc}
              alt="guitarist.tools demo video preview"
              className={styles.videoPosterImg}
              loading="lazy"
              decoding="async"
              onError={() => {
                if (!thumbSrc.includes('hqdefault')) {
                  setThumbSrc(`https://i.ytimg.com/vi/${YOUTUBE_VIDEO_ID}/hqdefault.jpg`);
                }
              }}
            />
            <span className={styles.videoPosterScrim} aria-hidden="true" />
            <span className={styles.videoPlayBadge} aria-hidden="true">
              <span className="material-symbols-outlined">play_arrow</span>
              <span>Play Demo</span>
            </span>
          </button>
        )}
      </div>

      <div className={styles.videoCaptionRow}>
        <span className={styles.videoCaptionText}>
          Quick walkthrough of daily practice, track extraction, tab playback, and NAM rigs.
        </span>
        <a
          href={YOUTUBE_VIDEO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.textLink}
        >
          <span>Watch on YouTube</span>
          <span className="material-symbols-outlined" aria-hidden="true">
            open_in_new
          </span>
        </a>
      </div>
    </div>
  );
}
