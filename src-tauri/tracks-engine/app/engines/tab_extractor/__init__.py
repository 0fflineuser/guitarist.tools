"""Experimental audio-to-guitar-tablature extraction pipeline facade."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

from app.engines.tab_extractor.ascii_render import render_bars_to_ascii
from app.engines.tab_extractor.basic_pitch_onnx import (
    BasicPitchOnnxEngine,
    decode_standard_basic_pitch_notes,
    ensure_basic_pitch_model,
    load_mono_22k,
)
from app.engines.tab_extractor.beat_grid import (
    build_sanitized_bar_grids,
    build_uniform_bar_grids,
)
from app.engines.tab_extractor.fretboard_viterbi import assign_fretboard_viterbi
from app.engines.tab_extractor.hybrid_decoder import (
    decode_hybrid_cleaned_notes,
    quantize_detected_notes_to_grid,
)
from app.engines.tab_extractor.slot_decoder import decode_beat_synchronous_slices
from app.engines.tab_extractor.types import (
    STANDARD_E_TUNING,
    BarGrid,
    ExtractedTabResult,
    ExtractionConfig,
    GuitarTuning,
)

__all__ = [
    "BasicPitchOnnxEngine",
    "ExtractedTabResult",
    "ExtractionConfig",
    "GuitarTuning",
    "STANDARD_E_TUNING",
    "extract_tab_from_audio",
    "extract_tab_from_track_dir",
]


def extract_tab_from_track_dir(
    track_dir: Path,
    models_cache_dir: Path,
    config: ExtractionConfig | None = None,
    engine: BasicPitchOnnxEngine | None = None,
) -> ExtractedTabResult:
    """Extract guitar tablature from an already-separated track directory."""
    cfg = config or ExtractionConfig()
    stem_path = track_dir / "stems" / f"{cfg.stem_name}.wav"
    if not stem_path.is_file():
        raise FileNotFoundError(f"Guitar stem not found: {stem_path}")

    bass_path = track_dir / "stems" / "bass.wav"
    beat_map_path = track_dir / "beat_map.json"
    beat_map = json.loads(beat_map_path.read_text()) if beat_map_path.is_file() else None
    use_bass = cfg.strategy in ("h3_guitar_bass_fused", "h4_hybrid_cleaned_onset")
    return extract_tab_from_audio(
        guitar_wav=stem_path,
        models_cache_dir=models_cache_dir,
        beat_map=beat_map,
        bass_wav=bass_path if (use_bass and bass_path.is_file()) else None,
        config=cfg,
        engine=engine,
    )


def extract_tab_from_audio(
    guitar_wav: Path,
    models_cache_dir: Path,
    beat_map: dict[str, Any] | None = None,
    bass_wav: Path | None = None,
    config: ExtractionConfig | None = None,
    engine: BasicPitchOnnxEngine | None = None,
) -> ExtractedTabResult:
    """Run the full audio -> neural posteriorgram -> DSP -> Viterbi tab extraction pipeline."""
    t0 = time.perf_counter()
    cfg = config or ExtractionConfig()
    bp_engine = engine or BasicPitchOnnxEngine(ensure_basic_pitch_model(models_cache_dir))

    mono_22k, duration_sec = load_mono_22k(
        guitar_wav, start_sec=cfg.start_sec, end_sec=cfg.end_sec
    )
    post = bp_engine.predict_array(mono_22k, duration_sec=duration_sec)
    bass_mono_22k = None
    bass_post = None
    if bass_wav is not None:
        bass_mono_22k, bass_dur = load_mono_22k(
            bass_wav, start_sec=cfg.start_sec, end_sec=cfg.end_sec
        )
        bass_post = bp_engine.predict_array(bass_mono_22k, duration_sec=bass_dur)

    bar_grids = _resolve_bar_grids(beat_map, duration_sec, cfg)
    if cfg.strategy == "h1_basic_pitch_standard":
        detected = decode_standard_basic_pitch_notes(
            post,
            onset_threshold=cfg.onset_threshold,
            frame_threshold=cfg.frame_threshold,
            min_midi=cfg.tuning.min_midi,
            max_midi=cfg.tuning.max_midi,
            min_duration_sec=cfg.min_note_duration_sec,
        )
        slices = quantize_detected_notes_to_grid(detected, bar_grids, cfg)
    elif cfg.strategy == "h4_hybrid_cleaned_onset":
        slices, detected = decode_hybrid_cleaned_notes(
            post,
            mono_22k,
            bar_grids,
            cfg,
            bass_post=bass_post,
            bass_mono_22k=bass_mono_22k,
        )
    else:
        slices, detected = decode_beat_synchronous_slices(
            post,
            mono_22k,
            bar_grids,
            cfg,
            bass_post=bass_post,
            bass_mono_22k=bass_mono_22k,
        )

    bars = assign_fretboard_viterbi(slices, bar_grids, cfg.tuning)
    median_bpm = _compute_median_bpm(bar_grids, beat_map)
    raw_ascii = render_bars_to_ascii(bars, cfg.tuning)
    elapsed = time.perf_counter() - t0

    return ExtractedTabResult(
        strategy=cfg.strategy,
        stem_name=cfg.stem_name,
        bpm=median_bpm,
        tuning=cfg.tuning,
        bars=bars,
        detected_notes=detected,
        raw_ascii=raw_ascii,
        elapsed_sec=elapsed,
        metadata={
            "barCount": len(bars),
            "noteCount": len(detected),
            "sliceCount": len(slices),
            "durationSec": round(duration_sec, 2),
        },
    )


def _resolve_bar_grids(
    beat_map: dict[str, Any] | None,
    duration_sec: float,
    cfg: ExtractionConfig,
) -> tuple[BarGrid, ...]:
    if beat_map is None:
        return build_uniform_bar_grids(
            duration_sec=duration_sec,
            bpm=120.0,
            subdivision_per_beat=cfg.subdivision_per_beat,
        )

    full_grids = build_sanitized_bar_grids(
        beat_map,
        subdivision_per_beat=cfg.subdivision_per_beat,
    )
    offset = float(cfg.start_sec or 0.0)
    end_t = float(cfg.end_sec) if cfg.end_sec is not None else offset + duration_sec
    if offset <= 0.0 and cfg.end_sec is None:
        return full_grids

    sliced: list[BarGrid] = []
    for bar in full_grids:
        if bar.end_sec <= offset or bar.start_sec >= end_t:
            continue
        shifted_slots = tuple(max(0.0, t - offset) for t in bar.slot_times)
        sliced.append(
            BarGrid(
                bar_index=len(sliced),
                start_sec=max(0.0, bar.start_sec - offset),
                end_sec=min(duration_sec, bar.end_sec - offset),
                beats=bar.beats,
                bpm=bar.bpm,
                steps_per_bar=bar.steps_per_bar,
                slot_times=shifted_slots,
            )
        )
    return tuple(sliced)


def _compute_median_bpm(
    bar_grids: tuple[BarGrid, ...],
    beat_map: dict[str, Any] | None,
) -> float:
    if beat_map and beat_map.get("median_bpm"):
        return float(beat_map["median_bpm"])
    if not bar_grids:
        return 120.0
    bpms = sorted(b.bpm for b in bar_grids)
    return float(bpms[len(bpms) // 2])
