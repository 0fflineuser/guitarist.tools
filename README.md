# guitarist.tools

Focused **Metal & Blues** guitar practice studio (Standard E) built as an offline-ready PWA with **React 19, TypeScript, Vite 8**, and a **3-tier Studio Precision design token system**.

## Core Features

- **Focused Mastery Curriculum (4 Stages × 3 Daily Techniques):** Practice at most 3 core techniques daily (10-minute configurable defaults) alongside your CAGED warm-up until hitting Graduation BPM targets, then graduate cleanly to the next stage.
- **Progressive Standard E Song Ladder:** Sequenced from *Breaking the Law* & *Holy Diver* through *For Whom the Bell Tolls*, *Seek & Destroy*, *Run to the Hills*, *The Trooper*, *Fade to Black*, *Creeping Death*, *Hallowed Be Thy Name*, *One*, and *Master of Puppets* — plus Electric Blues-Rock milestones. Includes Rhythm & Solo progress tracking, 1-click Ultimate Guitar / Songsterr lookup links, and a private **Personal Tab Paste Editor**.
- **Ergonomic Workout Runner:** Integrated drift-free Web Audio Metronome (30–300 BPM, subdivisions, tap tempo, Spacebar toggle), countdown timer with gentle end chime + manual *Done & Next*, interactive **CAGED 5-Shape Stepper (`C → A → G → E → D`)**, per-exercise BPM memory & personal-best sparklines, and mobile **Screen Wake Lock**.
- **Drag-and-Drop Routine Builder:** Drag exercises from the Technique & Song libraries into custom routines, drag handles to reorder (plus mobile/keyboard move buttons), and configure every block's duration, BPM, subdivision, CAGED scale, cues, and ASCII tabs.
- **Essential Studio Tools:** Full 22-fret **CAGED Fretboard Explorer** (pentatonic, triad & `b5` blue-note overlays), standalone **Metronome**, and Pitchy-powered **Chromatic Tuner**.
- **Local-First & Portable:** Zero backend — all progress, custom routines, BPM history, and personal pasted tabs persist in `localStorage` with 1-click **JSON Export / Import** backup.

## Development

```bash
npm install
npm run dev        # Start web PWA dev server
npm run tauri:dev  # Launch native macOS Rust CoreAudio desktop app (64-sample / 1.33ms + Fractal AM4 Ch 3-4 Dry DI)
npm run tauri:build# Build native macOS .app bundle
npm run test       # Run Vitest domain test suite
npm run typecheck  # Strict TypeScript check
npm run lint       # ESLint check
npm run build      # Typecheck + production Vite bundle
```
