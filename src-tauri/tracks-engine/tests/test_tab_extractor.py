"""Unit tests for the experimental audio-to-tablature extraction pipeline."""

from __future__ import annotations

import numpy as np

from app.engines.tab_extractor.ascii_render import render_bars_to_ascii
from app.engines.tab_extractor.basic_pitch_onnx import MIDI_OFFSET
from app.engines.tab_extractor.beat_grid import build_sanitized_bar_grids, build_uniform_bar_grids
from app.engines.tab_extractor.evaluator import GroundTruthNote, evaluate_extraction
from app.engines.tab_extractor.fretboard_viterbi import assign_fretboard_viterbi
from app.engines.tab_extractor.guitar_dsp import (
    apply_bass_root_fusion,
    suppress_distortion_harmonics,
)
from app.engines.tab_extractor.types import (
    STANDARD_E_TUNING,
    QuantizedPitchSlice,
)


def test_beat_grid_sanitizer_collapses_drumless_1beat_intro_and_keeps_5_4_bar() -> None:
    beats = []
    t = 0.1
    # 8 fragmented 1-beat "bars" during a drumless intro (like Seek & Destroy)
    for idx in range(8):
        beats.append(
            {"time": t, "beat_in_bar": 1, "bar_index": idx, "is_downbeat": True, "local_bpm": 140.0, "beats_per_bar": 1}
        )
        t += 0.43
    # Followed by a clean 4/4 bar, a genuine isolated 5/4 bar, and a clean 4/4 bar
    for bar_no, bpb in [(8, 4), (9, 5), (10, 4)]:
        for b in range(bpb):
            beats.append(
                {"time": t, "beat_in_bar": b + 1, "bar_index": bar_no, "is_downbeat": b == 0, "local_bpm": 140.0, "beats_per_bar": bpb}
            )
            t += 0.43

    bm = {"dominant_beats_per_bar": 4, "duration_seconds": t + 0.5, "beats": beats}
    grids = build_sanitized_bar_grids(bm, subdivision_per_beat=4)
    assert [g.beats for g in grids] == [4, 4, 4, 5, 4]
    assert grids[0].steps_per_bar == 16
    assert grids[3].steps_per_bar == 20


def test_distortion_harmonic_suppression_damps_octaves_and_twelfths_but_keeps_fifths() -> None:
    notes = np.zeros((10, 88), dtype=np.float32)
    onsets = np.zeros((10, 88), dtype=np.float32)
    d3 = 50 - MIDI_OFFSET
    a3 = 57 - MIDI_OFFSET   # +7st power chord fifth (must stay intact!)
    d4 = 62 - MIDI_OFFSET   # +12st 2nd harmonic distortion ghost
    a4 = 69 - MIDI_OFFSET   # +19st 3rd harmonic distortion ghost
    d5 = 74 - MIDI_OFFSET   # +24st 4th harmonic distortion ghost

    notes[:, d3] = 0.80
    notes[:, a3] = 0.65
    notes[:, d4] = 0.35
    notes[:, a4] = 0.30
    notes[:, d5] = 0.28
    onsets[2, [d3, a3, d4, a4, d5]] = 0.70  # Simultaneous amp-clipped attack

    cleaned = suppress_distortion_harmonics(notes, onsets)
    assert cleaned[2, d3] == 0.80
    assert cleaned[2, a3] == 0.65
    assert cleaned[2, d4] < 0.05
    assert cleaned[2, a4] < 0.05
    assert cleaned[2, d5] < 0.05


def test_bass_root_fusion_recovers_low_e2_when_bass_active_and_skips_when_silent() -> None:
    guitar = np.zeros((6, 88), dtype=np.float32)
    bass = np.zeros((6, 88), dtype=np.float32)
    e1 = 28 - MIDI_OFFSET
    e2 = 40 - MIDI_OFFSET
    e3 = 52 - MIDI_OFFSET

    guitar[:, e2] = 0.22
    guitar[:, e3] = 0.28  # Octave-up cabinet error
    bass[:, e1] = 0.70

    # Active bass -> E2 boosted above E3
    active_mask = np.ones(6, dtype=bool)
    fused = apply_bass_root_fusion(guitar, bass, bass_active_mask=active_mask, boost=0.45)
    assert fused[0, e2] > fused[0, e3]

    # Silent bass (solo guitar intro) -> unchanged
    silent_mask = np.zeros(6, dtype=bool)
    untouched = apply_bass_root_fusion(guitar, bass, bass_active_mask=silent_mask, boost=0.45)
    assert np.allclose(untouched, guitar)


def test_viterbi_keeps_open_a_pedal_and_places_breaking_the_law_on_a_string() -> None:
    grids = build_uniform_bar_grids(4.0, bpm=160.0, beats_per_bar=4, subdivision_per_beat=4)
    # A2 -> B2 -> C3 -> A2 -> B2 -> C3 (Breaking The Law motif)
    pitches_seq = [45, 47, 48, 45, 47, 48]
    slices = tuple(
        QuantizedPitchSlice(
            bar_index=0,
            step_in_bar=i * 2,
            time_sec=grids[0].slot_times[i * 2],
            pitches=(p,),
            durations_steps=(2,),
            confidences=(0.9,),
        )
        for i, p in enumerate(pitches_seq)
    )
    bars = assign_fretboard_viterbi(slices, grids, STANDARD_E_TUNING)
    assigned = [(col.notes[0].string_index, col.notes[0].fret) for col in bars[0].columns]
    # All on A string (string_index=4): frets 0, 2, 3, 0, 2, 3
    assert assigned == [(4, 0), (4, 2), (4, 3), (4, 0), (4, 2), (4, 3)]


def test_viterbi_anchors_seek_and_destroy_motif_around_7th_fret_across_open_a_pedal() -> None:
    grids = build_uniform_bar_grids(4.0, bpm=140.0, beats_per_bar=4, subdivision_per_beat=4)
    # A2 (A-0), A2 (A-0), D4 (G-7), D#4 (G-8), D4 (G-7), A2 (A-0), A3 (D-7), A#3 (D-8), A3 (D-7)
    seq = [45, 45, 62, 63, 62, 45, 57, 58, 57]
    slices = tuple(
        QuantizedPitchSlice(
            bar_index=0,
            step_in_bar=i,
            time_sec=grids[0].slot_times[i],
            pitches=(p,),
            durations_steps=(1,),
            confidences=(0.9,),
        )
        for i, p in enumerate(seq)
    )
    bars = assign_fretboard_viterbi(slices, grids, STANDARD_E_TUNING)
    assigned = [(col.notes[0].string_index, col.notes[0].fret) for col in bars[0].columns]
    # Expect open A (4, 0), G string 7-8-7 (2, 7/8/7), open A (4, 0), D string 7-8-7 (3, 7/8/7)
    assert assigned[0] == (4, 0)
    assert assigned[2:5] == [(2, 7), (2, 8), (2, 7)]
    assert assigned[5] == (4, 0)
    assert assigned[6:9] == [(3, 7), (3, 8), (3, 7)]

    ascii_out = render_bars_to_ascii(bars, STANDARD_E_TUNING)
    assert "G|" in ascii_out and "7" in ascii_out and "8" in ascii_out


def test_evaluator_detects_exact_match_and_octave_error_separately() -> None:
    grids = build_uniform_bar_grids(2.0, bpm=120.0, beats_per_bar=4, subdivision_per_beat=4)
    # Ground truth: E2 (40) and A2 (45)
    gt = (
        GroundTruthNote(0, 0, 0.0, 0.25, 40, 5, 0),
        GroundTruthNote(0, 4, 0.5, 0.75, 45, 4, 0),
    )
    # Prediction: E3 (52, octave error!) and A2 (45, exact!)
    slices = (
        QuantizedPitchSlice(0, 0, 0.0, (52,), (2,), (0.8,)),
        QuantizedPitchSlice(0, 4, 0.5, (45,), (2,), (0.9,)),
    )
    pred_bars = assign_fretboard_viterbi(slices, grids, STANDARD_E_TUNING)
    metrics = evaluate_extraction("UnitTest", "h4_hybrid_cleaned_onset", "guitar", gt, pred_bars, grids, STANDARD_E_TUNING, 0.01)
    assert metrics.note_f1 == 0.5
    assert metrics.chroma_note_f1 == 1.0
    assert metrics.octave_error_rate == 0.5
    assert metrics.exact_string_fret_acc == 1.0
