# guitarist.tools

Practice tools for guitarists that run in the browser, installable as a PWA.

## Features

- **CAGED: Explore**: any major/minor scale in each of the five CAGED shapes, with note-name or interval labels and pentatonic/chord highlighting.
- **CAGED: Practice**: random key/scale/shape challenges (filterable); with a guitar connected, play the shape root to root and back to solve them.
- **Rhythm**: downpicking, gallop and sixteenth-note timing drills with streaks and accuracy.
- **Play**: an audio-reactive visualizer, and an "infinite tab" that transcribes what you play (copyable as text).
- **Tabs**: paste a plain-text tab (or load an example) and play it in wait mode. The cursor advances when you play the right note and marks clean, corrected and skipped notes. Supports practice sections, looping and alternate tunings from string labels.
- **Legato**: hammer-on/pull-off drills that detect whether a note was picked.
- **Blues Coach**: 12-bar backing track in five keys, strumming grading, and a blues-scale fretboard with live chord tones.
- **Tools** (floating button): guitar/mic connection with level meter, tuner, and metronome.

## Architecture notes

- `src/audio/guitarInput.js`: the audio engine (mic stream, pitch, onset and attack detection). It lives outside React; components use the hooks in `src/audio/hooks.js` so the tree is not re-rendered every animation frame.
- `src/utils/metronomeLogic.js`: a lookahead Web Audio `Metronome` class. Each feature creates its own instance.
- `src/audio/useTimingTrainer.js`: shared grading, streak and latency-calibration logic for Rhythm and Blues.
- `src/utils/tabParser.js` / `src/utils/tabFollower.js`: text-tab parsing and the wait-mode score follower (pure functions).
- `src/components/Fretboard.jsx`: a data-driven fretboard (`getNote(string, fret, midi)`) used by every mode.

## Getting Started

### Prerequisites

- Node.js (and npm)

### Installation

1. Install the dependencies:
   ```bash
   npm install
   ```

### Development

To start the development server with Hot Module Replacement (HMR):

```bash
npm run dev
```

This will start the app locally (usually at `http://localhost:5173`).

## Production Build

To produce an optimized production bundle:

```bash
npm run build
```

This command will output the production-ready static files into the `dist` directory.

You can preview the production build locally by running:

```bash
npm run preview
```

## Deployment

This application is configured to deploy automatically to GitHub Pages via a GitHub Actions workflow.

### Deploying to GitHub Pages

Deployment is completely automated. Any code pushed to the `main` branch will automatically trigger the GitHub Actions workflow (`.github/workflows/deploy.yml`), which builds the static assets and publishes them to GitHub Pages.

To deploy a new version:
1. Commit your changes.
2. Push to the `main` branch:
   ```bash
   git push origin main
   ```
