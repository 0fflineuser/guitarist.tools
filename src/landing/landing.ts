import '../styles/index.css';
import './landing.css';

const THEME_KEY = 'color-scheme';
const YOUTUBE_ID = 'UYn9fmuRc7U';

interface ShowcaseMeta {
  readonly title: string;
  readonly badge: string;
  readonly darkSrc: string;
  readonly lightSrc: string;
  readonly alt: string;
}

const SHOWCASE_SCREENS: Record<string, ShowcaseMeta> = {
  songs: {
    title: 'guitarist.tools — Songs Studio',
    badge: 'Desktop release',
    darkSrc: './screenshots/songs-dark.webp',
    lightSrc: './screenshots/songs-light.webp',
    alt: 'guitarist.tools Songs Studio showing multi-stem waveforms, loop controls, and the Smart Metronome bar',
  },
  tabs: {
    title: 'guitarist.tools — Tabs Library & Editor',
    badge: 'Web & Desktop',
    darkSrc: './screenshots/tabs-dark.webp',
    lightSrc: './screenshots/tabs-light.webp',
    alt: 'guitarist.tools Tab Editor showing labeled studio toolbar bands, guitar tablature with bends and vibrato, and rig playback selector',
  },
  rigs: {
    title: 'guitarist.tools — Rig Builder',
    badge: 'Web & Desktop',
    darkSrc: './screenshots/rig-dark.webp',
    lightSrc: './screenshots/rig-light.webp',
    alt: 'guitarist.tools Rig Builder showing an EVH 5150 III Neural Amp Modeler head, Mesa 4x12 cabinet IR, reverb, and Tube Screamer pedalboard',
  },
};

function getResolvedTheme(): 'light' | 'dark' {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  const content = meta?.content;
  if (content === 'light' || content === 'dark') return content;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function syncThemeUI(theme: 'light' | 'dark'): void {
  document.documentElement.dataset.theme = theme;

  const toggle = document.getElementById('theme-toggle');
  const icon = document.getElementById('theme-toggle-icon');
  const label = document.getElementById('theme-toggle-label');
  const nextLabel = theme === 'dark' ? 'light' : 'dark';

  if (toggle) {
    toggle.setAttribute('aria-label', `Switch to ${nextLabel} mode`);
    toggle.setAttribute('title', `Switch to ${nextLabel} mode`);
  }
  if (icon) icon.textContent = theme === 'dark' ? 'light_mode' : 'dark_mode';
  if (label) label.textContent = theme === 'dark' ? 'Light' : 'Dark';

  document.querySelectorAll<HTMLImageElement>('img[data-dark][data-light]').forEach((img) => {
    const targetSrc = theme === 'dark' ? img.dataset.dark : img.dataset.light;
    if (targetSrc && img.getAttribute('src') !== targetSrc) {
      img.setAttribute('src', targetSrc);
    }
  });
}

function initThemeToggle(): void {
  syncThemeUI(getResolvedTheme());

  const toggle = document.getElementById('theme-toggle');
  toggle?.addEventListener('click', () => {
    const next: 'light' | 'dark' = getResolvedTheme() === 'dark' ? 'light' : 'dark';
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) meta.content = next;
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // Ignore storage errors in restricted contexts.
    }
    syncThemeUI(next);
  });

  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', () => {
    syncThemeUI(getResolvedTheme());
  });
}

function initShowcaseTabs(): void {
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-showcase-tab]'));
  const titleEl = document.getElementById('hero-shot-title');
  const badgeEl = document.getElementById('hero-shot-badge');
  const imgEl = document.getElementById('hero-shot-img') as HTMLImageElement | null;
  if (tabs.length === 0 || !imgEl) return;

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      const id = tab.dataset.showcaseTab;
      if (!id || !(id in SHOWCASE_SCREENS)) return;
      const meta = SHOWCASE_SCREENS[id]!;
      const theme = getResolvedTheme();

      for (const candidate of tabs) {
        const isActive = candidate === tab;
        candidate.setAttribute('aria-selected', String(isActive));
        candidate.classList.toggle('showcase-tab-active', isActive);
      }

      if (titleEl) titleEl.textContent = meta.title;
      if (badgeEl) badgeEl.textContent = meta.badge;
      imgEl.dataset.dark = meta.darkSrc;
      imgEl.dataset.light = meta.lightSrc;
      imgEl.alt = meta.alt;
      imgEl.setAttribute('src', theme === 'dark' ? meta.darkSrc : meta.lightSrc);
    });
  }
}

function initYouTubeFacade(): void {
  const posterBtn = document.getElementById('yt-poster-btn');
  const posterImg = document.getElementById('yt-poster-img') as HTMLImageElement | null;
  const frame = document.getElementById('yt-video-frame');

  posterImg?.addEventListener('error', () => {
    if (!posterImg.src.includes('hqdefault')) {
      posterImg.src = `https://i.ytimg.com/vi/${YOUTUBE_ID}/hqdefault.jpg`;
    }
  });

  posterBtn?.addEventListener('click', () => {
    if (!frame) return;
    const iframe = document.createElement('iframe');
    iframe.className = 'video-iframe';
    iframe.src = `https://www.youtube-nocookie.com/embed/${YOUTUBE_ID}?autoplay=1&rel=0`;
    iframe.title = 'guitarist.tools walkthrough video';
    iframe.allow =
      'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
    iframe.allowFullscreen = true;
    frame.replaceChildren(iframe);
  });
}

initThemeToggle();
initShowcaseTabs();
initYouTubeFacade();
