import { useId } from 'react';
import styles from './BrandMark.module.css';

interface BrandLogoMarkProps {
  readonly size: number;
}

export function BrandLogoMark({ size }: BrandLogoMarkProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const bgId = `brand-bg-${uid}`;
  const accentId = `brand-accent-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={styles.svg}
    >
      <defs>
        <linearGradient id={bgId} x1="32" y1="0" x2="32" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#17171f" />
          <stop offset="100%" stopColor="#09090c" />
        </linearGradient>
        <linearGradient id={accentId} x1="32" y1="18" x2="32" y2="45" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9ca5ff" />
          <stop offset="100%" stopColor="#6b77ff" />
        </linearGradient>
      </defs>
      <rect
        x="1"
        y="1"
        width="62"
        height="62"
        rx="15"
        fill={`url(#${bgId})`}
        stroke="#ffffff"
        strokeOpacity="0.16"
        strokeWidth="1.5"
      />
      <path
        d="M32 11.5C20.5 11.5 13.5 16.4 13.5 24.4C13.5 34.4 22.8 47.4 29.7 52.7C31.05 53.75 32.95 53.75 34.3 52.7C41.2 47.4 50.5 34.4 50.5 24.4C50.5 16.4 43.5 11.5 32 11.5Z"
        fill="#191922"
        stroke="#f4f4f5"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
      <rect x="22.2" y="23.5" width="3.8" height="14.5" rx="1.9" fill="#f4f4f5" fillOpacity="0.92" />
      <rect x="30.1" y="18.5" width="3.8" height="24.5" rx="1.9" fill={`url(#${accentId})`} />
      <rect x="38.0" y="23.5" width="3.8" height="14.5" rx="1.9" fill="#f4f4f5" fillOpacity="0.92" />
    </svg>
  );
}

interface BrandWordmarkProps {
  readonly size?: 'sm' | 'md';
}

export function BrandWordmark({ size = 'sm' }: BrandWordmarkProps) {
  return (
    <span className={`${styles.wordmark} ${size === 'md' ? styles.wordmarkMd : ''}`}>
      <span className={styles.primary}>guitarist</span>
      <span className={styles.tld}>.tools</span>
    </span>
  );
}
