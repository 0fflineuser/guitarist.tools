export const GITHUB_REPO_URL = 'https://github.com/Guitarist-Tools/guitarist.tools';
export const LATEST_RELEASE_URL = 'https://github.com/Guitarist-Tools/guitarist.tools/releases/latest';
export const YOUTUBE_VIDEO_ID = 'UYn9fmuRc7U';
export const YOUTUBE_VIDEO_URL = 'https://youtu.be/UYn9fmuRc7U';

export interface LandingFeatureItem {
  readonly id: 'songs' | 'tabs' | 'rigs';
  readonly tabLabel: string;
  readonly index: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly description: string;
  readonly highlights: readonly string[];
  readonly desktopNote?: string;
  readonly darkShot: string;
  readonly lightShot: string;
  readonly alt: string;
}

export const LANDING_FEATURES: readonly LandingFeatureItem[] = [
  {
    id: 'songs',
    tabLabel: 'Track Extraction & Smart Metronome',
    index: '01',
    eyebrow: 'Songs Studio',
    title: 'Add any song, isolate stems, and play along',
    description:
      'Drop in a song from your library and separate vocals, drums, bass, and lead/rhythm guitar locally on your machine. Mute the guitar to become the guitarist, slow down tricky solos, loop any section, and lock into the groove with a Smart Metronome that follows the track’s real dynamic tempo.',
    highlights: [
      'Local AI stem separation into isolated guitar, drum, bass, and vocal tracks',
      'Smart Metronome that tracks dynamic tempo changes bar-by-bar',
      'Variable speed, section looping, synced tabs, and play-along video recording',
    ],
    desktopNote: 'Desktop release',
    darkShot: './screenshots/songs-dark.webp',
    lightShot: './screenshots/songs-light.webp',
    alt: 'guitarist.tools Songs Studio showing multi-stem waveforms, loop controls, and the Smart Metronome bar',
  },
  {
    id: 'tabs',
    tabLabel: 'Tab Authoring & Playback',
    index: '02',
    eyebrow: 'Tabs Library & Editor',
    title: 'Author guitar tabs and hear them played back',
    description:
      'Write multi-track guitar tablature with fast keyboard shortcuts or import existing PDF, Guitar Pro, MusicXML, and ASCII tabs. Capture bends, vibrato, hammer-ons, pull-offs, slides, palm muting, and rhythms — then hit play to hear your riffs through your own configured guitar rigs.',
    highlights: [
      'Multi-track tab editor with full articulations, timing, and folder organization',
      'Live playback routed directly through your Neural Amp Modeling rigs',
      'Clean PDF export and portable JSON backups',
    ],
    darkShot: './screenshots/tabs-dark.webp',
    lightShot: './screenshots/tabs-light.webp',
    alt: 'guitarist.tools Tab Editor showing labeled studio toolbar bands, guitar tablature with bends and vibrato, and rig playback selector',
  },
  {
    id: 'rigs',
    tabLabel: 'Neural Amp Rigs',
    index: '03',
    eyebrow: 'Rig Builder',
    title: 'Configure custom rigs with Neural Amp Modeling',
    description:
      'Dial in clean, crunch, or high-gain tones using real Neural Amp Modeler (NAM) captures, cabinet impulse responses, overdrive pedals, and reverb. Save as many presets as you like and switch rigs seamlessly whenever you play back tabs or practice.',
    highlights: [
      'Real-time Neural Amp Modeler (.nam) captures & cabinet IRs in-app',
      'Drag-and-drop signal chain with pre-amp pedals and post-FX loop',
      'Built-in presets ready out of the box plus custom .nam file import',
    ],
    darkShot: './screenshots/rig-dark.webp',
    lightShot: './screenshots/rig-light.webp',
    alt: 'guitarist.tools Rig Builder showing an EVH 5150 III Neural Amp Modeler head, Mesa 4x12 cabinet IR, reverb, and Tube Screamer pedalboard',
  },
];

export interface PracticePill {
  readonly icon: string;
  readonly title: string;
  readonly copy: string;
}

export const DAILY_PRACTICE_PILLS: readonly PracticePill[] = [
  {
    icon: 'play_circle',
    title: 'Daily Practice Routines',
    copy: 'Build structured routines, run timed sessions, and track streaks and BPM personal bests.',
  },
  {
    icon: 'graphic_eq',
    title: 'Technique Drills',
    copy: 'Live pitch & rhythm feedback for gallops, bend intonation, legato, and scale heatmaps.',
  },
  {
    icon: 'straighten',
    title: 'Tuner & CAGED Fretboard',
    copy: 'Chromatic tuner, standalone metronome, and interactive CAGED shapes for 6, 7, or 8 strings.',
  },
  {
    icon: 'lock_open',
    title: 'Local-First & Free Forever',
    copy: 'No accounts, no cloud lock-in, no subscriptions. Everything lives locally on your device.',
  },
];
