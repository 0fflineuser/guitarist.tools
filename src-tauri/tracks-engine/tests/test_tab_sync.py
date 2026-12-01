"""Unit tests for guitar-stem DTW tab-to-audio synchronization."""

from __future__ import annotations

import numpy as np

from app.engines.tab_extractor.tab_sync import (
    SYNC_SR,
    align_beat_synchronous_dtw,
    align_features_with_dtw,
    extract_audio_sync_features,
    synthesize_tab_sync_features,
)


def _synth_guitar_riff(
    note_sequence: list[tuple[int, float]],
    sr: int = SYNC_SR,
    lead_silence_sec: float = 0.0,
    tail_silence_sec: float = 0.0,
) -> np.ndarray:
    """Synthesize a clean harmonic guitar-like test signal with known bar start times."""
    chunks: list[np.ndarray] = []
    if lead_silence_sec > 0:
        chunks.append(np.zeros(int(lead_silence_sec * sr), dtype=np.float32))
    for midi, dur_sec in note_sequence:
        n_samples = max(1, int(dur_sec * sr))
        t = np.arange(n_samples, dtype=np.float32) / sr
        f0 = 440.0 * (2.0 ** ((midi - 69) / 12.0))
        env = np.exp(-2.5 * t) * np.minimum(1.0, t / 0.01)
        sig = (
            0.7 * np.sin(2.0 * np.pi * f0 * t)
            + 0.35 * np.sin(2.0 * np.pi * f0 * 2.0 * t)
            + 0.20 * np.sin(2.0 * np.pi * f0 * 3.0 * t)
        ) * env
        chunks.append(sig.astype(np.float32))
    if tail_silence_sec > 0:
        chunks.append(np.zeros(int(tail_silence_sec * sr), dtype=np.float32))
    return np.concatenate(chunks)


def test_dtw_sync_finds_exact_intro_offset_and_tempo_shift() -> None:
    # 4 bars at 120 BPM (2.0s/bar): E2, G2, A2, B2 — but audio starts after 2.4s silence
    # and plays bars 3-4 slightly faster (~1.7s/bar).
    bars = [
        {
            "index": i,
            "stepsPerBar": 8,
            "beats": 4,
            "columns": [
                {"stepInBar": 0, "notes": [{"midiNote": midi, "durationSteps": 4}]},
                {"stepInBar": 4, "notes": [{"midiNote": midi + 7, "durationSteps": 4}]},
            ],
        }
        for i, midi in enumerate([40, 43, 45, 47])
    ]

    lead_in = 2.4
    audio = _synth_guitar_riff(
        [
            (40, 1.0),
            (47, 1.0),
            (43, 1.0),
            (50, 1.0),
            (45, 0.85),
            (52, 0.85),
            (47, 0.85),
            (54, 0.85),
        ],
        lead_silence_sec=lead_in,
        tail_silence_sec=1.5,
    )
    audio_dur = len(audio) / SYNC_SR

    audio_feats = extract_audio_sync_features(audio)
    tab_feats, bar_spans = synthesize_tab_sync_features(bars, default_bpm=120.0)
    timings, confidence = align_features_with_dtw(
        tab_feats, audio_feats, bar_spans, audio_duration_sec=audio_dur
    )

    assert len(timings) == 4
    assert confidence > 0.65
    # Bar 0 should lock near the 2.4s riff entrance (within ±0.25s)
    assert abs(timings[0].start_sec - lead_in) < 0.25
    # Bar 1 starts near 4.4s, Bar 2 near 6.4s, Bar 3 near 8.1s
    assert abs(timings[1].start_sec - 4.4) < 0.28
    assert abs(timings[2].start_sec - 6.4) < 0.30
    assert abs(timings[3].start_sec - 8.1) < 0.32
    # Strict monotonic ordering
    for i in range(1, len(timings)):
        assert timings[i].start_sec > timings[i - 1].start_sec


def test_beat_synchronous_dtw_locks_bars_to_real_beats_even_with_wrong_tab_bpm() -> None:
    # Real song is 150 BPM (0.40s/beat = 1.60s/bar) starting after a 4-beat (1.6s) drum intro.
    # Tab metadata falsely claims 120 BPM, yet beat-sync DTW locks straight onto beat 4 (1.60s)!
    bars = [
        {
            "index": i,
            "stepsPerBar": 8,
            "beats": 4,
            "bpm": 120,
            "columns": [
                {"stepInBar": 0, "notes": [{"midiNote": midi, "durationSteps": 4}]},
                {"stepInBar": 4, "notes": [{"midiNote": midi + 5, "durationSteps": 4}]},
            ],
        }
        for i, midi in enumerate([40, 43, 45, 48])
    ]
    beat_dur = 0.40
    audio = _synth_guitar_riff(
        [
            (40, 0.8),
            (45, 0.8),
            (43, 0.8),
            (48, 0.8),
            (45, 0.8),
            (50, 0.8),
            (48, 0.8),
            (53, 0.8),
        ],
        lead_silence_sec=4 * beat_dur,
        tail_silence_sec=4 * beat_dur,
    )
    audio_dur = len(audio) / SYNC_SR
    beat_times = [round(k * beat_dur, 4) for k in range(25)]
    audio_feats = extract_audio_sync_features(audio)

    timings, confidence = align_beat_synchronous_dtw(
        bars=bars,
        audio_features=audio_feats,
        beat_times=beat_times,
        audio_duration_sec=audio_dur,
    )

    assert len(timings) == 4
    assert confidence > 0.70
    assert abs(timings[0].start_sec - 1.60) < 0.22
    assert abs(timings[1].start_sec - 3.20) < 0.22
    assert abs(timings[2].start_sec - 4.80) < 0.22
    assert abs(timings[3].start_sec - 6.40) < 0.22

