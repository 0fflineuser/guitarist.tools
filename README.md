# guitarist.tools

A free, local-first guitar practice studio, tablature workstation, Neural Amp Modeler rig, and AI stem separator — available in your browser and as a native desktop app for **macOS, Windows, and Linux**.

---

## Getting Started

### Option 1: Use in the Browser (No Install)
Open **[guitarist.tools](https://guitarist.tools)** in Chrome, Edge, Safari, or Firefox.
Everything runs locally in your browser: practice routines, live guitar drills (CAGED, Galloping, Legato, Bending), Tab Builder, Tab Player with real Neural Amp Modeler tones, Rig Builder, and Chromatic Tuner.

### Option 2: Install the Desktop App *(Recommended)*
Download the latest installer for your OS from **[GitHub Releases](https://github.com/Guitarist-Tools/guitarist.tools/releases/latest)**:

- **macOS (Apple Silicon & Intel):** Download the `.dmg`, open it, and drag **Guitarist Tools** into **Applications**.
  *(First launch on macOS Sequoia 15+ if not Apple-notarized: open Terminal and run `xattr -cr "/Applications/Guitarist Tools.app"`, or allow it in **System Settings → Privacy & Security → Open Anyway**.)*
- **Windows (x64):** Download and run the `.exe` (NSIS) or `.msi` installer.
  *(First launch on Windows: click **More info → Run anyway** if SmartScreen prompts for an unsigned installer.)*
- **Linux (x64):** Download the `.AppImage`, `.deb`, or `.rpm` package.

The Desktop app adds ultra-low-latency native USB audio interface support (**CoreAudio / WASAPI / ALSA**), local **Songs Studio** stem separation, and optional offline voice routine building.

---

## First 5 Minutes

1. **Plug in your guitar** (USB audio interface, amp modeler, or microphone) and pick your input device in **Settings → Audio Interface**.
2. **Create a practice routine** in **Practice → Builder** by dragging exercises (CAGED, CAGED Shapes, CAGED Heatmap, Galloping, Legato, Bending, or Songs) into your canvas, then click **Run** or **Use Today**.
3. **Practice tabs** in **Tabs** — play along with built-in Neural Amp Modeler tones, drag to loop sections, adjust speed (`25%–150%`), or build and export your own vector PDF tabs.
4. **Back up or move data anytime** in **Settings** via 1-click JSON export/import. All data stays on your device.

---

## Optional Local Features

Core practice tools, tabs, amp modeling, and manual routine building work immediately with **zero extra installs**. Only set up the tools below if you want these optional offline features:

### Songs Studio (Stem Separation & Smart Metronome — Desktop)
Splits any audio/video song locally into Vocals, Drums, Bass, Lead/Rhythm Guitar, Piano, and Other stems with automatic beat/tempo mapping and synced tablature.

1. Install **Python 3.12** and **FFmpeg**:
   - **macOS:** `brew install python@3.12 ffmpeg`
   - **Windows:** `winget install Python.Python.3.12 Gyan.FFmpeg`
   - **Linux (Ubuntu/Debian):** `sudo apt install python3.12 python3.12-venv ffmpeg`
2. Open **Songs** in the app and click **Install Extraction Engine** (one-time automatic setup).

**GPU acceleration:** on Linux the engine provisions its Python environment with `uv` and asks it to detect the installed GPU, picking matching CUDA, ROCm, or XPU PyTorch wheels. When `uv` cannot determine a compatible driver it falls back to CPU; AMD users can force ROCm wheels by launching with `UV_TORCH_BACKEND=rocm7.2`. Override the choice before launching the app (for example `cpu`, `cu130`, `rocm7.2`); an explicit value always wins over automatic detection. Setting `UV_TORCH_BACKEND=cpu` on Linux also opts into the pre-built CPU-only Studio Runtime Pack instead of installing wheels with `uv`.

### Smart Speech to Text Features (Voice Routine Builder — Desktop)
Lets you speak naturally in **Builder** (e.g. *"10 minutes of galloping at 140 BPM and play the solo of The Trooper at 85%"*) to assemble and edit routines 100% offline.

1. Install **[Ollama](https://ollama.com)** (macOS: `brew install ollama`, Windows: `winget install Ollama.Ollama`, Linux: `curl -fsSL https://ollama.com/install.sh | sh`).
2. Open **Settings → Smart speech to text features** and toggle it **On**.
   *(One-time download of ~2.65 GB: Whisper `base.en` ~145 MB + Ollama `qwen3:4b` ~2.5 GB. Leave disabled if you only want manual drag-and-drop routine building.)*

### Scanned PDF Tab Import *(Optional)*
Text-based tab PDFs import offline out of the box. For image/scanned PDFs, you can optionally add a Gemini API key in **Settings**.

---

## Contributing

Interested in fixing bugs, improving DSP/audio accuracy, or adding features? Read **[CONTRIBUTING.md](CONTRIBUTING.md)** for the architecture overview, philosophy, local dev setup, and testing checklist.
