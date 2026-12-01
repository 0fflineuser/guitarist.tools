"""Head-to-head benchmark of YourMT3+ (YPTF.MoE+Multi) vs Basic Pitch H1-H4 on identical tabs."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

import mido
import mt3_infer
import soundfile as sf

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "src-tauri" / "tracks-engine"))
sys.path.insert(0, str(REPO_ROOT / "scripts"))

from app.engines.tab_extractor.ascii_render import render_bars_to_ascii  # noqa: E402
from app.engines.tab_extractor.beat_grid import (  # noqa: E402
    build_sanitized_bar_grids,
    build_uniform_bar_grids,
)
from app.engines.tab_extractor.evaluator import (  # noqa: E402
    EvaluationMetrics,
    align_tab_bars_to_grids,
    evaluate_extraction,
)
from app.engines.tab_extractor.fretboard_viterbi import assign_fretboard_viterbi  # noqa: E402
from app.engines.tab_extractor.hybrid_decoder import quantize_detected_notes_to_grid  # noqa: E402
from app.engines.tab_extractor.types import (  # noqa: E402
    STANDARD_E_TUNING,
    DetectedNote,
    ExtractionConfig,
)
from eval_tab_extraction import (  # noqa: E402
    build_breaking_the_law_intro_gt,
    build_the_trooper_intro_gt,
    compute_oracle_viterbi_accuracy,
    synthesize_clean_di_benchmark,
)

DATA_DIR = Path("/Users/mgechev/Library/Application Support/tools.guitarist.studio")
CKPT_PATH = (
    DATA_DIR
    / "models_cache"
    / "mt3_infer"
    / "yourmt3"
    / "mc13_256_g4_all_v7_mt3f_sqr_rms_moe_wf4_n8k2_silu_rope_rp_b36_nops"
    / "last.ckpt"
)
GUITAR_GM_PROGRAMS = frozenset(range(24, 32))  # GM 24..31: Acoustic/Clean/Overdriven/Distortion Guitar


def midi_to_detected_notes(
    midi: mido.MidiFile,
    guitar_programs_only: bool,
    min_midi: int = 40,
    max_midi: int = 88,
    time_offset_sec: float = 0.0,
) -> tuple[DetectedNote, ...]:
    """Convert mido.MidiFile from YourMT3+ into DetectedNote events in wall-clock seconds."""
    tpb = midi.ticks_per_beat or 480
    tempo = 500_000  # default 120 BPM
    for tr in midi.tracks:
        for msg in tr:
            if msg.type == "set_tempo":
                tempo = msg.tempo
                break

    events: list[DetectedNote] = []
    for tr in midi.tracks:
        active_prog = 0
        cur_sec = 0.0
        open_notes: dict[tuple[int, int], tuple[float, int]] = {}
        for msg in tr:
            cur_sec += mido.tick2second(msg.time, tpb, tempo)
            if msg.type == "set_tempo":
                tempo = msg.tempo
            elif msg.type == "program_change":
                active_prog = msg.program
            elif msg.type == "note_on" and msg.velocity > 0:
                if getattr(msg, "channel", 0) == 9:
                    continue
                if guitar_programs_only and active_prog not in GUITAR_GM_PROGRAMS:
                    continue
                if min_midi <= msg.note <= max_midi:
                    open_notes[(msg.channel, msg.note)] = (cur_sec, msg.velocity)
            elif msg.type == "note_off" or (msg.type == "note_on" and msg.velocity == 0):
                key = (getattr(msg, "channel", 0), msg.note)
                if key in open_notes:
                    start_t, vel = open_notes.pop(key)
                    end_t = max(start_t + 0.04, cur_sec)
                    events.append(
                        DetectedNote(
                            midi_note=msg.note,
                            start_sec=start_t + time_offset_sec,
                            end_sec=end_t + time_offset_sec,
                            confidence=vel / 127.0,
                        )
                    )
        # Close any unterminated notes at end of clip
        for (_, pitch), (start_t, vel) in open_notes.items():
            events.append(
                DetectedNote(
                    midi_note=pitch,
                    start_sec=start_t + time_offset_sec,
                    end_sec=max(start_t + 0.08, cur_sec) + time_offset_sec,
                    confidence=vel / 127.0,
                )
            )

    events.sort(key=lambda e: (e.start_sec, e.midi_note))
    return tuple(events)


def transcribe_slice(
    model: Any, audio_path: Path, start_sec: float, end_sec: float
) -> tuple[mido.MidiFile, float]:
    info = sf.info(str(audio_path))
    sr = info.samplerate
    f0 = int(max(0.0, start_sec) * sr)
    f1 = int(min(info.duration, end_sec) * sr)
    wav, _ = sf.read(str(audio_path), start=f0, frames=max(0, f1 - f0), dtype="float32")
    mono = wav.mean(axis=1) if wav.ndim == 2 else wav
    t0 = time.perf_counter()
    midi = model.transcribe(mono, sr=sr)
    return midi, time.perf_counter() - t0


def format_table(rows: list[EvaluationMetrics]) -> str:
    header = (
        f"{'Benchmark':<34} | {'Strategy':<24} | {'Stem':<7} | "
        f"{'NoteF1':>6} {'Prec':>5} {'Rec':>5} | {'ChrmF1':>6} | "
        f"{'FrmF1':>5} | {'OctErr':>6} | {'TabSF':>5} {'OrcSF':>5} | {'Time':>5}"
    )
    sep = "-" * len(header)
    lines = [header, sep]
    for r in rows:
        lines.append(
            f"{r.song_title:<34} | {r.strategy:<24} | {r.stem_name:<7} | "
            f"{r.note_f1:6.3f} {r.note_precision:5.3f} {r.note_recall:5.3f} | {r.chroma_note_f1:6.3f} | "
            f"{r.frame_f1:5.3f} | {r.octave_error_rate:6.1%} | "
            f"{r.exact_string_fret_acc:5.1%} {r.oracle_viterbi_string_fret_acc:5.1%} | {r.elapsed_sec:4.1f}s"
        )
    return "\n".join(lines)


def main() -> None:
    practice = json.loads((DATA_DIR / "practice.json").read_text())
    tabs_by_title = {t["title"]: t["tracks"][0]["bars"] for t in practice["tabSongs"]}
    sad_bars = tabs_by_title["Seek and Destroy"]

    print("Loading YourMT3+ (YPTF.MoE+Multi) on MPS...", flush=True)
    model = mt3_infer.load_model("yourmt3", checkpoint_path=str(CKPT_PATH), device="mps", auto_download=False)
    cfg = ExtractionConfig(subdivision_per_beat=4, max_polyphony=3)

    rows: list[EvaluationMetrics] = []
    ascii_samples: list[tuple[str, str]] = []

    # 1. Clean DI Sanity Benchmark
    clean_wav, clean_gt = synthesize_clean_di_benchmark(sad_bars, bpm=140.0)
    clean_grids = build_uniform_bar_grids(8.0, bpm=140.0, beats_per_bar=4, subdivision_per_beat=4)
    clean_oracle = compute_oracle_viterbi_accuracy(sad_bars, clean_grids, 0, 4)
    midi, dt = transcribe_slice(model, clean_wav, 0.0, 8.0)
    for mode_label, g_only in [("YourMT3+ (AllPitched)", False), ("YourMT3+ (GuitarGM)", True)]:
        notes = midi_to_detected_notes(midi, guitar_programs_only=g_only)
        slices = quantize_detected_notes_to_grid(notes, clean_grids, cfg)
        bars = assign_fretboard_viterbi(slices, clean_grids, STANDARD_E_TUNING)
        rows.append(
            evaluate_extraction(
                "Clean DI: Seek & Destroy (4b)", mode_label, "di", clean_gt, bars, clean_grids, STANDARD_E_TUNING, dt, oracle_viterbi_acc=clean_oracle
            )
        )

    # 2. Real Studio Songs — transcribe once per (song, stem) slice and evaluate all sub-ranges!
    song_specs = [
        (
            "0a3f3e879f93",
            0.0,
            195.0,
            [
                ("Seek & Destroy: Intro1 (17b)", sad_bars, 0, 17, True),
                ("Seek & Destroy: Intro1-2 (24b)", sad_bars, 0, 24, False),
                ("Seek & Destroy: Pre-Solo (112b)", sad_bars, 0, 112, False),
            ],
        ),
        (
            "18f83bf0f054",
            50.0,
            100.0,
            [
                ("Run To The Hills: Gallop V2 (8b)", tabs_by_title["Run to the Hills"][22:], 26, 8, True),
                ("Run To The Hills: Gallop+Ch (30b)", tabs_by_title["Run to the Hills"][22:], 26, 30, False),
            ],
        ),
        (
            "eead1faf4d37",
            0.0,
            12.0,
            [
                ("Breaking The Law: Intro (4b)", build_breaking_the_law_intro_gt(), 1, 4, True),
            ],
        ),
        (
            "b9a57b5336e0",
            0.0,
            8.0,
            [
                ("The Trooper: Intro (2b)", build_the_trooper_intro_gt(), 1, 2, True),
            ],
        ),
    ]

    for jid, t_start, t_end, eval_slices in song_specs:
        track_dir = DATA_DIR / "tracks" / jid
        bm = json.loads((track_dir / "beat_map.json").read_text())
        grids = build_sanitized_bar_grids(bm, subdivision_per_beat=4)

        for stem_label, wav_path, modes in [
            ("guitar", track_dir / "stems" / "guitar.wav", [("YourMT3+ (AllPitched)", False), ("YourMT3+ (GuitarGM)", True)]),
            ("fullmix", track_dir / "normalized.wav", [("YourMT3+ (GuitarGM)", True)]),
        ]:
            print(f"Transcribing {jid} [{stem_label}] ({t_start:.0f}s..{t_end:.0f}s)...", flush=True)
            midi, dt = transcribe_slice(model, wav_path, t_start, t_end)
            for mode_label, g_only in modes:
                notes = midi_to_detected_notes(midi, guitar_programs_only=g_only, time_offset_sec=t_start)
                slices = quantize_detected_notes_to_grid(notes, grids, cfg)
                bars = assign_fretboard_viterbi(slices, grids, STANDARD_E_TUNING)

                for bench_name, gt_bars, offset, n_bars, show_ascii in eval_slices:
                    gt_notes = align_tab_bars_to_grids(gt_bars, grids, start_bar_offset=offset, max_bars=n_bars)
                    oracle_acc = compute_oracle_viterbi_accuracy(gt_bars, grids, offset, n_bars)
                    m = evaluate_extraction(
                        bench_name, mode_label, stem_label, gt_notes, bars, grids, STANDARD_E_TUNING, dt, oracle_viterbi_acc=oracle_acc
                    )
                    rows.append(m)
                    if show_ascii and stem_label == "guitar" and not g_only:
                        excerpt = bars[offset : offset + min(4, n_bars)]
                        ascii_samples.append(
                            (f"{bench_name} [YourMT3+ AllPitched on guitar.wav]", render_bars_to_ascii(excerpt, STANDARD_E_TUNING, bars_per_row=4, skip_empty_bars=False))
                        )

    print("\n" + format_table(rows))
    print("\n=== SAMPLE YOURMT3+ EXTRACTED ASCII TABS ===")
    for title, tab in ascii_samples:
        print(f"\n--- {title} ---\n{tab}")


if __name__ == "__main__":
    main()
