# guitarist.tools

A local-first **guitar practice studio, tab workstation, amp/pedalboard rig, and AI stem extractor** available both in the browser at **[guitarist.tools](https://guitarist.tools)** and as a native cross-platform desktop app (**macOS, Windows, and Linux**) powered by **Tauri 2 + Rust**.

## Download

- **Web App:** [https://guitarist.tools](https://guitarist.tools) — runs directly in modern browsers with real-time Neural Amp Modeler (NAM) WASM playback, Tab Builder, Rig Builder, and Web Audio (`getUserMedia`) live drills.
- **Desktop App (Recommended for USB interfaces & stem extraction):** Download installers for **macOS (Apple Silicon & Intel)**, **Windows (x64)**, and **Linux (AppImage / deb / rpm)** from [GitHub Releases](https://github.com/Guitarist-Tools/guitarist.tools/releases/latest).

## Features

### Practice & Live Guitar Drills
- **Live Audio Interface Support:** Plug in any guitar amp modeler or USB audio interface (Fractal AM4/FM3/FM9/Axe-Fx, Line 6 Helix, Neural DSP Quad Cortex, Boss Katana, Focusrite Scarlett, UA Apollo, etc.). The desktop app uses a native Rust `cpal` backend (**CoreAudio / WASAPI / ALSA**) with hardware latency compensation and dedicated **USB Channels 3–4 (Dry DI)** tapping; the web app uses browser `getUserMedia`.
- **Gallop & Rhythm Sync:** Real-time pick-attack onset detection plotted directly against a 16th-note metronome waveform grid with tight/close/off-grid timing telemetry and automatic latency calibration.
- **Bending Intonation Trainer:** Real-time cent-accurate pitch gauge and trace for Regular Bends (¼, ½, Full, 1½, 2-step) and Unison Bends with reference tone & target drone.
- **Legato & CAGED Live Drills:** Real-time hammer-on/pull-off speed & evenness tracking plus an interactive **CAGED 5-Shape Stepper** (`C → A → G → E → D`) that lights up notes on the fretboard as you play them.
- **Focused Curriculum & Routine Builder:** 4-stage mastery roadmap, progressive Metal & Blues song ladder, drag-and-drop custom workout builder, BPM personal-best sparklines, and a dedicated Workout Runner with drift-free metronome and timer.

### Tablature & Tone Studio
- **Interactive Tab Builder:** Guitar-Pro-style engraved tablature editor with keyboard/click fret entry (`0–24`), durations, palm mutes, bends, hammer-ons/pull-offs, slides, vibrato, ties, drag-selection batch edits, loop pinning, bar context menus, and folder organization in IndexedDB.
- **Interactive Tab Player:** Real 48 kHz dry DI guitar sample playback routed through **dual-mono stereo Neural Amp Modeler (NAM) WASM**, variable speed (`25%–150%`), drag-to-loop ranges, count-in metronome, live play-along note matching, and desktop AI PDF tab import.
- **Engraved Vector PDF Export:** Export any tab from the Tab Builder, Tabs Library, Routine Builder, or Curriculum directly to clean print-ready vector PDFs.
- **Rig Builder:** Visual dual-rail pedalboard featuring classic stompboxes (compressor, TS808, Klon, DS-1, Rat, Metal Dist, Fuzz, 7-band EQ, Chorus, Phaser, Tremolo, Delay, Reverb), bundled Neural Amp Modeler captures, custom `.nam` and Cabinet IR loading, and saved rig presets shared across all players.
- **6, 7 & 8-String + Custom Tunings:** Global guitar setup in Settings plus per-tab string count and tuning overrides across the Tab Builder, Tab Player, PDF Export, Chromatic Tuner, CAGED Fretboard, and live drills.

### Track Extraction *(Desktop App)*
- **Local AI Stem Separation:** Runs a local Python FastAPI sidecar using **FFmpeg**, **MDX-Net / BS-RoFormer**, and **HT-Demucs 6-stem** to split songs into Vocals, Drums, Bass, Guitar, Piano, and Other stems (with optional Lead/Rhythm guitar splitting).
- **Beat & Tempo Mapping:** Uses **Beat This!** to detect barlines and BPM for synced multi-track playback, solo/mute mixing, speed control, and bar-accurate looping—100% locally on your machine.

### Local-First & Portable
- All practice logs, routines, custom rigs, and Tab Builder folders/tabs are stored locally with 1-click **JSON Backup Export / Import** to move seamlessly between Desktop and Web.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Web Audio API + AudioWorklet, `@opendaw/nam-wasm`, `pitchy`, IndexedDB
- **Desktop Audio & Shell:** Tauri 2, Rust (`cpal`, CoreAudio HAL latency queries, WASAPI, ALSA)
- **Track Extraction Sidecar:** Python, FastAPI, FFmpeg, BS-RoFormer / MDX-Net, HT-Demucs, Beat This!

## Development

```bash
npm install
npm run dev         # Start web dev server
npm run tauri:dev   # Launch native desktop app (requires Rust toolchain)
npm run tauri:build # Build desktop installer locally for the current OS
npm run test        # Run Vitest test suite
npm run typecheck   # TypeScript type check
npm run lint        # ESLint check
npm run build       # Typecheck + production web build
```

To run the Rust backend unit tests:

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

## Releases & Deployment

```bash
npm run release -- patch      # Verify checks, bump version across package.json/tauri.conf.json/Cargo.toml, tag vX.Y.Z, and push
npm run release -- minor      # Cut a minor release (or `major`, or explicit `X.Y.Z`)
npm run release -- --dry-run  # Preview release steps without modifying files or pushing
npm run deploy:pages          # Deploy web app to GitHub Pages only
```

- Pushing to `main` triggers [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) to test, build, and deploy the web app to **GitHub Pages**.
- Pushing a `v*.*.*` tag triggers [`.github/workflows/release.yml`](.github/workflows/release.yml) to build native desktop installers for **macOS (Apple Silicon & Intel)**, **Windows (x64)**, and **Linux (x64)** and publish them to **GitHub Releases**.
