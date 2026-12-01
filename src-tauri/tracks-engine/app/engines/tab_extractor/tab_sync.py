"""Synchronize existing guitar tablature bars to an extracted song's real audio timeline.

Primary mode (when `beat_map.json` is available): Beat-Synchronous Half-Beat DTW.
Pools guitar-stem CQT chroma + RMS activity onto the real neural drum-locked half-beat
grid and aligns the tab's exact musical half-beats 1:1 against the song's real beats.
This eliminates bar-to-bar wobble, tracks arbitrary tempo changes cleanly, and is immune
to inaccurate placeholder BPM metadata in uploaded tab files.

Fallback mode (no beat map): High-resolution frame-level subsequence DTW (46ms hop).
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
from typing import Any

import librosa
import numpy as np

SYNC_SR = 22050
SYNC_HOP = 1024  # ~46.4 ms per frame (~21.53 fps) for crisp chroma & onset resolution
SYNC_FPS = SYNC_SR / SYNC_HOP
BEAT_SNAP_TOLERANCE_SEC = 0.075
MIN_BAR_DURATION_SEC = 0.08
CACHE_VERSION = "v2_beatsync"


@dataclass(frozen=True)
class SyncedBarTiming:
    """Aligned audio start and end timestamp (seconds) for one tab bar."""

    bar_index: int
    start_sec: float
    end_sec: float


@dataclass(frozen=True)
class TabSyncResult:
    """Complete tab-to-audio synchronization mapping for a track."""

    strategy: str
    stem_used: str
    confidence: float
    offset_sec: float
    audio_duration_sec: float
    bars: tuple[SyncedBarTiming, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "strategy": self.strategy,
            "stem_used": self.stem_used,
            "confidence": round(self.confidence, 4),
            "offset_sec": round(self.offset_sec, 4),
            "audio_duration_sec": round(self.audio_duration_sec, 4),
            "bars": [
                {
                    "bar_index": b.bar_index,
                    "start_sec": round(b.start_sec, 4),
                    "end_sec": round(b.end_sec, 4),
                }
                for b in self.bars
            ],
        }


def select_sync_audio_file(track_dir: Path, preferred_role: str = "rhythm") -> tuple[str, Path]:
    """Pick the cleanest separated guitar stem (or normalized WAV mix fallback) for tab alignment."""
    role = preferred_role.lower().strip()
    if role in ("lead", "solo"):
        candidates = ("guitar", "lead_guitar", "rhythm_guitar", "other")
    else:
        candidates = ("guitar", "rhythm_guitar", "lead_guitar", "other")

    search_dirs = (track_dir / "stems", track_dir)
    for directory in search_dirs:
        if not directory.is_dir():
            continue
        for stem_name in candidates:
            for ext in (".wav", ".flac", ".mp3"):
                path = directory / f"{stem_name}{ext}"
                if path.is_file():
                    return stem_name, path

    normalized = track_dir / "normalized.wav"
    if normalized.is_file():
        return "normalized", normalized

    for source_path in sorted(track_dir.glob("source.*")):
        if source_path.is_file():
            return "source", source_path

    raise FileNotFoundError(f"No audio stem or WAV file found in {track_dir}")


def extract_audio_sync_features(
    mono_audio: np.ndarray,
    sr: int = SYNC_SR,
    hop_length: int = SYNC_HOP,
) -> np.ndarray:
    """Compute (13, T) L2-normalized guitar-range CQT chroma + scaled RMS activity features."""
    if len(mono_audio) < hop_length:
        return np.zeros((13, 1), dtype=np.float32)

    chroma = librosa.feature.chroma_cqt(
        y=mono_audio.astype(np.float32),
        sr=sr,
        hop_length=hop_length,
        fmin=librosa.note_to_hz("E2"),
        n_octaves=5,
        bins_per_octave=24,
    ).astype(np.float32)

    rms = librosa.feature.rms(
        y=mono_audio.astype(np.float32),
        frame_length=hop_length * 2,
        hop_length=hop_length,
    )[0].astype(np.float32)

    n_frames = min(chroma.shape[1], len(rms))
    chroma = chroma[:, :n_frames]
    rms = rms[:n_frames]

    p85 = float(np.percentile(rms, 85)) if n_frames > 0 else 0.0
    activity = np.clip(rms / max(p85, 1e-5), 0.0, 1.0)
    active_gate = (activity > 0.08).astype(np.float32)

    norms = np.linalg.norm(chroma, axis=0, keepdims=True)
    chroma_norm = np.where(norms > 1e-6, chroma / np.maximum(norms, 1e-6), 0.0)
    chroma_norm *= active_gate[None, :]

    features = np.vstack([chroma_norm * 0.90, activity[None, :] * 0.45]).astype(np.float32)
    return features


def _build_half_beat_times(beat_times: list[float], audio_duration_sec: float) -> np.ndarray:
    """Expand neural beat timestamps into a dense half-beat (8th-note) time grid."""
    clean = sorted(t for t in beat_times if 0.0 <= t <= audio_duration_sec)
    if len(clean) < 2:
        return np.asarray(clean, dtype=np.float64)

    hb: list[float] = []
    for i in range(len(clean) - 1):
        t0 = clean[i]
        t1 = clean[i + 1]
        hb.append(t0)
        hb.append(0.5 * (t0 + t1))
    last_dt = max(0.12, min(1.5, clean[-1] - clean[-2]))
    hb.append(clean[-1])
    hb.append(min(audio_duration_sec, clean[-1] + 0.5 * last_dt))
    return np.asarray(hb, dtype=np.float64)


def _pool_audio_features_to_grid(
    audio_features: np.ndarray,
    grid_times: np.ndarray,
    fps: float = SYNC_FPS,
) -> np.ndarray:
    """Pool frame-level (13, T) audio features onto each half-beat interval [grid[j], grid[j+1]]."""
    n_slots = max(0, len(grid_times) - 1)
    n_frames = audio_features.shape[1]
    if n_slots == 0 or n_frames == 0:
        return np.zeros((13, 1), dtype=np.float32)

    pooled_chroma = np.zeros((12, n_slots), dtype=np.float32)
    pooled_act = np.zeros(n_slots, dtype=np.float32)

    for j in range(n_slots):
        f0 = max(0, min(n_frames - 1, int(round(grid_times[j] * fps))))
        f1 = max(f0 + 1, min(n_frames, int(round(grid_times[j + 1] * fps))))
        seg_chroma = np.mean(audio_features[:12, f0:f1], axis=1)
        seg_act = float(np.max(audio_features[12, f0:f1]))
        norm = float(np.linalg.norm(seg_chroma))
        if norm > 1e-6 and seg_act > 0.04:
            pooled_chroma[:, j] = (seg_chroma / norm) * 0.90
        pooled_act[j] = seg_act

    return np.vstack([pooled_chroma, pooled_act[None, :]]).astype(np.float32)


def synthesize_tab_half_beat_features(
    bars: list[dict[str, Any]],
) -> tuple[np.ndarray, list[tuple[int, int]]]:
    """Synthesize BPM-independent half-beat (8th-note) pitch-class + activity features from TabBar[]."""
    bar_spans: list[tuple[int, int]] = []
    chroma_blocks: list[np.ndarray] = []
    act_blocks: list[np.ndarray] = []
    cursor = 0

    for bar in bars:
        beats = max(1, int(round(float(bar.get("beats") or 4.0))))
        n_hb = beats * 2
        steps_per_bar = max(1, int(bar.get("stepsPerBar") or 8))

        bar_chroma = np.zeros((12, n_hb), dtype=np.float32)
        bar_act = np.zeros(n_hb, dtype=np.float32)

        for col in bar.get("columns", []):
            notes = col.get("notes") or []
            if not notes:
                continue
            step = max(0, int(col.get("stepInBar", 0)))
            h_start = min(n_hb - 1, int(round((step / steps_per_bar) * n_hb)))
            for note in notes:
                midi = int(note.get("midiNote", 40))
                dur_steps = max(1.0, float(note.get("durationSteps") or 1.0))
                h_end = max(
                    h_start + 1,
                    min(n_hb, int(round(((step + dur_steps) / steps_per_bar) * n_hb))),
                )
                pc = midi % 12
                fifth_pc = (midi + 7) % 12
                weight = 0.75 if note.get("tied") else 1.0
                bar_chroma[pc, h_start:h_end] += weight
                bar_chroma[fifth_pc, h_start:h_end] += 0.20 * weight
                bar_act[h_start:h_end] = 0.45

        norms = np.linalg.norm(bar_chroma, axis=0, keepdims=True)
        bar_chroma = np.where(norms > 1e-6, (bar_chroma / np.maximum(norms, 1e-6)) * 0.90, 0.0)
        chroma_blocks.append(bar_chroma)
        act_blocks.append(bar_act)
        bar_spans.append((cursor, cursor + n_hb))
        cursor += n_hb

    if not chroma_blocks:
        return np.zeros((13, 1), dtype=np.float32), []

    features = np.vstack(
        [np.concatenate(chroma_blocks, axis=1), np.concatenate(act_blocks, axis=0)[None, :]]
    ).astype(np.float32)
    return features, bar_spans


def synthesize_tab_sync_features(
    bars: list[dict[str, Any]],
    default_bpm: float = 120.0,
    fps: float = SYNC_FPS,
) -> tuple[np.ndarray, list[tuple[int, int]]]:
    """Render existing TabBar[] JSON into a frame-level (13, T_tab) feature matrix (fallback when no beat map)."""
    current_bpm = max(35.0, min(320.0, float(default_bpm or 120.0)))
    bar_spans: list[tuple[int, int]] = []
    chroma_blocks: list[np.ndarray] = []
    activity_blocks: list[np.ndarray] = []
    cursor_frame = 0

    for bar in bars:
        raw_bpm = bar.get("bpm")
        if raw_bpm is not None and float(raw_bpm) >= 35.0:
            current_bpm = max(35.0, min(320.0, float(raw_bpm)))
        beats = max(0.5, float(bar.get("beats") or 4.0))
        steps_per_bar = max(1, int(bar.get("stepsPerBar") or 8))
        bar_dur_sec = beats * (60.0 / current_bpm)
        n_frames = max(2, int(round(bar_dur_sec * fps)))

        bar_chroma = np.zeros((12, n_frames), dtype=np.float32)
        bar_act = np.zeros(n_frames, dtype=np.float32)

        for col in bar.get("columns", []):
            notes = col.get("notes") or []
            if not notes:
                continue
            step = max(0, int(col.get("stepInBar", 0)))
            frac_start = min(0.999, step / steps_per_bar)
            f_start = min(n_frames - 1, int(round(frac_start * n_frames)))
            for note in notes:
                midi = int(note.get("midiNote", 40))
                dur_steps = max(1.0, float(note.get("durationSteps") or 1.0))
                frac_end = min(1.0, (step + dur_steps) / steps_per_bar)
                f_end = max(f_start + 1, min(n_frames, int(round(frac_end * n_frames))))
                pc = midi % 12
                fifth_pc = (midi + 7) % 12
                attack_boost = 0.75 if note.get("tied") else 1.0
                bar_chroma[pc, f_start:f_end] += attack_boost
                bar_chroma[fifth_pc, f_start:f_end] += 0.20 * attack_boost
                bar_act[f_start:f_end] = 1.0

        norms = np.linalg.norm(bar_chroma, axis=0, keepdims=True)
        bar_chroma = np.where(norms > 1e-6, bar_chroma / np.maximum(norms, 1e-6), 0.0)
        chroma_blocks.append(bar_chroma)
        activity_blocks.append(bar_act)
        bar_spans.append((cursor_frame, cursor_frame + n_frames))
        cursor_frame += n_frames

    if not chroma_blocks:
        return np.zeros((13, 1), dtype=np.float32), []

    full_chroma = np.concatenate(chroma_blocks, axis=1)
    full_act = np.concatenate(activity_blocks, axis=0)
    features = np.vstack([full_chroma * 0.90, full_act[None, :] * 0.45]).astype(np.float32)
    return features, bar_spans


def _build_alignment_cost_matrix(
    tab_features: np.ndarray,
    audio_features: np.ndarray,
) -> np.ndarray:
    """Build (N_tab, N_audio) cosine+activity cost matrix that penalizes active-vs-silence mismatch."""
    tab_chroma = tab_features[:12]
    aud_chroma = audio_features[:12]
    tab_active = (tab_features[12] > 0.04).astype(np.float32)
    aud_active = (audio_features[12] > 0.04).astype(np.float32)

    tab_unit = tab_chroma / np.maximum(np.linalg.norm(tab_chroma, axis=0, keepdims=True), 1e-6)
    aud_unit = aud_chroma / np.maximum(np.linalg.norm(aud_chroma, axis=0, keepdims=True), 1e-6)

    sim = np.clip(tab_unit.T @ aud_unit, 0.0, 1.0)
    both_active = np.outer(tab_active, aud_active)
    both_silent = np.outer(1.0 - tab_active, 1.0 - aud_active)
    mismatch = 1.0 - both_active - both_silent

    cost = (both_active * (1.0 - sim)) + (both_silent * 0.08) + (mismatch * 1.15)
    return cost.astype(np.float64)


def _apply_start_anchor_prior(
    cost_matrix: np.ndarray,
    audio_features: np.ndarray,
    max_window_slots: int,
) -> np.ndarray:
    """Anchor full-song tabs near the guitar stem's first active entrance to prevent chorus-2 lock."""
    n_tab, n_audio = cost_matrix.shape
    active_slots = np.nonzero(audio_features[12] > 0.06)[0]
    if len(active_slots) == 0:
        return cost_matrix
    first_active = int(active_slots[0])
    active_span = int(active_slots[-1]) - first_active + 1
    if n_tab < 0.48 * max(1, active_span):
        return cost_matrix

    adjusted = cost_matrix.copy()
    max_allowed = min(n_audio - 1, first_active + max_window_slots)
    if max_allowed + 1 < n_audio:
        excess = np.arange(n_audio - (max_allowed + 1), dtype=np.float64)
        adjusted[0, max_allowed + 1 :] += 25.0 + 0.08 * excess
    return adjusted


def _compute_path_confidence(
    tab_features: np.ndarray,
    audio_features: np.ndarray,
    tab_idx: np.ndarray,
    audio_idx: np.ndarray,
) -> float:
    tab_chroma_path = tab_features[:12, tab_idx]
    audio_chroma_path = audio_features[:12, audio_idx]
    tab_norms = np.linalg.norm(tab_chroma_path, axis=0)
    audio_norms = np.linalg.norm(audio_chroma_path, axis=0)
    active_mask = tab_norms > 0.1
    if not np.any(active_mask):
        return 0.5
    dots = np.sum(tab_chroma_path[:, active_mask] * audio_chroma_path[:, active_mask], axis=0)
    denom = np.maximum(tab_norms[active_mask] * audio_norms[active_mask], 1e-6)
    return float(np.clip(np.mean(dots / denom), 0.0, 1.0))


def _finalize_monotonic_timings(
    raw_starts: list[float],
    raw_last_end: float,
    audio_duration_sec: float,
) -> tuple[SyncedBarTiming, ...]:
    timings: list[SyncedBarTiming] = []
    for i, t_start in enumerate(raw_starts):
        if i > 0 and t_start < timings[-1].start_sec + MIN_BAR_DURATION_SEC:
            t_start = timings[-1].start_sec + MIN_BAR_DURATION_SEC
        t_start = min(t_start, max(0.0, audio_duration_sec - MIN_BAR_DURATION_SEC))
        if i > 0:
            prev = timings[-1]
            timings[-1] = SyncedBarTiming(
                bar_index=prev.bar_index,
                start_sec=prev.start_sec,
                end_sec=max(prev.start_sec + MIN_BAR_DURATION_SEC, t_start),
            )
        timings.append(SyncedBarTiming(bar_index=i, start_sec=t_start, end_sec=raw_last_end))

    if timings:
        last = timings[-1]
        final_end = max(
            last.start_sec + MIN_BAR_DURATION_SEC, min(audio_duration_sec, raw_last_end)
        )
        timings[-1] = SyncedBarTiming(
            bar_index=last.bar_index, start_sec=last.start_sec, end_sec=final_end
        )
    return tuple(timings)


def align_beat_synchronous_dtw(
    bars: list[dict[str, Any]],
    audio_features: np.ndarray,
    beat_times: list[float],
    audio_duration_sec: float,
    fps: float = SYNC_FPS,
) -> tuple[tuple[SyncedBarTiming, ...], float]:
    """Align tab half-beats directly onto Beat This! neural half-beats for rock-solid barline lock."""
    tab_hb_feats, bar_hb_spans = synthesize_tab_half_beat_features(bars)
    n_tab = tab_hb_feats.shape[1]
    if n_tab == 0 or not bar_hb_spans or len(beat_times) < 8:
        return (), 0.0

    # Evaluate native 1x beat grid (and 2x subdivided grid if beat tracker locked onto half-time)
    grid_candidates: list[np.ndarray] = [_build_half_beat_times(beat_times, audio_duration_sec)]
    if len(beat_times) * 2 < n_tab * 0.78:
        # Subdivide beats 2x (half-time beat map -> full-time)
        subdivided = _build_half_beat_times(beat_times, audio_duration_sec)
        grid_candidates.append(_build_half_beat_times(subdivided.tolist(), audio_duration_sec))
    elif len(beat_times) * 2 > n_tab * 1.65 and len(beat_times) >= 16:
        # Downsample beats 0.5x (double-time beat map -> normal-time)
        grid_candidates.append(_build_half_beat_times(beat_times[::2], audio_duration_sec))

    step_sizes = np.array([[1, 1], [1, 2], [2, 1]], dtype=np.int32)
    # Strong diagonal preference keeps barlines strictly locked 1:1 to real drum beats
    weights = np.array([1.0, 2.55, 2.55], dtype=np.float64)

    best_timings: tuple[SyncedBarTiming, ...] = ()
    best_conf = -1.0

    for hb_times in grid_candidates:
        aud_hb_feats = _pool_audio_features_to_grid(audio_features, hb_times, fps=fps)
        n_aud = aud_hb_feats.shape[1]
        if n_aud < 4:
            continue

        use_subseq = n_aud >= int(n_tab * 1.01)
        cost = _build_alignment_cost_matrix(tab_hb_feats, aud_hb_feats)
        if use_subseq:
            # Allow up to ~32 half-beats (~16 beats / 4 bars) window from first guitar activity
            cost = _apply_start_anchor_prior(cost, aud_hb_feats, max_window_slots=32)

        _, wp = librosa.sequence.dtw(
            C=cost,
            step_sizes_sigma=step_sizes,
            weights_mul=weights,
            subseq=use_subseq,
            backtrack=True,
        )
        path = wp[::-1]
        tab_idx = path[:, 0]
        aud_idx = path[:, 1]

        # Map each tab half-beat to its aligned audio half-beat index (rounded to exact beat grid!)
        tab_to_aud = np.zeros(n_tab, dtype=np.float64)
        counts = np.zeros(n_tab, dtype=np.float64)
        np.add.at(tab_to_aud, tab_idx, aud_idx)
        np.add.at(counts, tab_idx, 1.0)
        valid = counts > 0
        if np.any(valid):
            vf = np.nonzero(valid)[0]
            tab_to_aud = np.interp(np.arange(n_tab), vf, tab_to_aud[valid] / counts[valid])

        raw_starts: list[float] = []
        for hb_start, _ in bar_hb_spans:
            mapped_slot = float(tab_to_aud[min(n_tab - 1, max(0, hb_start))])
            # Snap bar start to the nearest integer half-beat (preferring whole beats on even indices)
            slot_idx = int(np.clip(round(mapped_slot), 0, len(hb_times) - 2))
            raw_starts.append(float(hb_times[slot_idx]))

        last_hb_end = min(n_tab - 1, max(0, bar_hb_spans[-1][1] - 1))
        end_slot = int(np.clip(round(float(tab_to_aud[last_hb_end])) + 1, 1, len(hb_times) - 1))
        raw_last_end = float(hb_times[end_slot])

        timings = _finalize_monotonic_timings(raw_starts, raw_last_end, audio_duration_sec)
        conf = _compute_path_confidence(tab_hb_feats, aud_hb_feats, tab_idx, aud_idx)
        if conf > best_conf:
            best_conf = conf
            best_timings = timings

    return best_timings, max(0.0, best_conf)


def align_features_with_dtw(
    tab_features: np.ndarray,
    audio_features: np.ndarray,
    bar_spans: list[tuple[int, int]],
    audio_duration_sec: float,
    beat_times: list[float] | None = None,
    fps: float = SYNC_FPS,
) -> tuple[tuple[SyncedBarTiming, ...], float]:
    """Fallback frame-level slope-constrained DTW when no neural beat map is present."""
    n_tab = tab_features.shape[1]
    n_audio = audio_features.shape[1]
    if n_tab == 0 or n_audio == 0 or not bar_spans:
        return (), 0.0

    use_subseq = n_audio >= int(n_tab * 1.02)
    step_sizes = np.array([[1, 1], [1, 2], [2, 1]], dtype=np.int32)
    weights = np.array([1.0, 2.25, 2.25], dtype=np.float64)
    cost_matrix = _build_alignment_cost_matrix(tab_features, audio_features)
    if use_subseq:
        cost_matrix = _apply_start_anchor_prior(
            cost_matrix, audio_features, max_window_slots=int(round(18.0 * fps))
        )

    _, wp = librosa.sequence.dtw(
        C=cost_matrix,
        step_sizes_sigma=step_sizes,
        weights_mul=weights,
        subseq=use_subseq,
        backtrack=True,
    )
    path = wp[::-1]
    tab_idx = path[:, 0]
    audio_idx = path[:, 1]

    tab_to_audio = np.zeros(n_tab, dtype=np.float64)
    counts = np.zeros(n_tab, dtype=np.float64)
    np.add.at(tab_to_audio, tab_idx, audio_idx)
    np.add.at(counts, tab_idx, 1.0)
    valid = counts > 0
    if np.any(valid):
        valid_frames = np.nonzero(valid)[0]
        tab_to_audio = np.interp(
            np.arange(n_tab), valid_frames, tab_to_audio[valid] / counts[valid]
        )

    raw_starts: list[float] = []
    for f_start, _ in bar_spans:
        clamped_f = min(n_tab - 1, max(0, f_start))
        raw_starts.append(max(0.0, min(audio_duration_sec, float(tab_to_audio[clamped_f]) / fps)))

    last_end_frame = min(n_tab - 1, max(0, bar_spans[-1][1] - 1))
    raw_last_end = max(
        raw_starts[-1] + MIN_BAR_DURATION_SEC,
        min(audio_duration_sec, (float(tab_to_audio[last_end_frame]) + 1.0) / fps),
    )

    if beat_times:
        beats_arr = np.asarray(sorted(beat_times), dtype=np.float64)
        if len(beats_arr) > 0:
            snapped: list[float] = []
            for t in raw_starts:
                idx = int(np.searchsorted(beats_arr, t))
                best_t = t
                best_dist = BEAT_SNAP_TOLERANCE_SEC
                for cand_idx in (idx - 1, idx):
                    if 0 <= cand_idx < len(beats_arr):
                        dist = abs(float(beats_arr[cand_idx]) - t)
                        if dist <= best_dist:
                            best_dist = dist
                            best_t = float(beats_arr[cand_idx])
                snapped.append(best_t)
            raw_starts = snapped

    timings = _finalize_monotonic_timings(raw_starts, raw_last_end, audio_duration_sec)
    confidence = _compute_path_confidence(tab_features, audio_features, tab_idx, audio_idx)
    return timings, confidence


def _load_beat_map_info(track_dir: Path) -> tuple[list[float], float | None]:
    beat_path = track_dir / "beat_map.json"
    if not beat_path.is_file():
        return [], None
    try:
        payload = json.loads(beat_path.read_text(encoding="utf-8"))
        beats = [float(b["time"]) for b in payload.get("beats", []) if "time" in b]
        median_bpm_raw = payload.get("median_bpm")
        median_bpm = (
            float(median_bpm_raw)
            if median_bpm_raw is not None and float(median_bpm_raw) > 35.0
            else None
        )
        return beats, median_bpm
    except Exception:
        return [], None


def _compute_tab_fingerprint(
    bars: list[dict[str, Any]], default_bpm: float, preferred_role: str
) -> str:
    digest = hashlib.sha256()
    digest.update(
        f"{CACHE_VERSION}:{preferred_role}:{round(float(default_bpm), 2)}:{len(bars)}:".encode(
            "utf-8"
        )
    )
    sample_indices = sorted({0, len(bars) // 2, max(0, len(bars) - 1)})
    for idx in sample_indices:
        if 0 <= idx < len(bars):
            digest.update(json.dumps(bars[idx], sort_keys=True).encode("utf-8"))
    return digest.hexdigest()[:16]


def sync_tab_to_track_dir(
    track_dir: Path,
    bars: list[dict[str, Any]],
    default_bpm: float = 120.0,
    preferred_role: str = "rhythm",
    force: bool = False,
) -> TabSyncResult:
    """Synchronize existing TabBar[] JSON to a separated track directory (with disk cache)."""
    if not bars:
        return TabSyncResult(
            strategy="beat_sync_chroma_dtw",
            stem_used="none",
            confidence=0.0,
            offset_sec=0.0,
            audio_duration_sec=0.0,
            bars=(),
        )

    cache_path = track_dir / "tab_sync_cache.json"
    fingerprint = _compute_tab_fingerprint(bars, default_bpm, preferred_role)
    if not force and cache_path.is_file():
        try:
            cache_data = json.loads(cache_path.read_text(encoding="utf-8"))
            cached = cache_data.get(fingerprint)
            if isinstance(cached, dict) and len(cached.get("bars", [])) == len(bars):
                return TabSyncResult(
                    strategy=str(cached.get("strategy", "beat_sync_chroma_dtw")),
                    stem_used=str(cached.get("stem_used", "guitar")),
                    confidence=float(cached.get("confidence", 0.0)),
                    offset_sec=float(cached.get("offset_sec", 0.0)),
                    audio_duration_sec=float(cached.get("audio_duration_sec", 0.0)),
                    bars=tuple(
                        SyncedBarTiming(
                            bar_index=int(b["bar_index"]),
                            start_sec=float(b["start_sec"]),
                            end_sec=float(b["end_sec"]),
                        )
                        for b in cached["bars"]
                    ),
                )
        except Exception:
            pass

    stem_used, audio_path = select_sync_audio_file(track_dir, preferred_role=preferred_role)
    mono_audio, _ = librosa.load(str(audio_path), sr=SYNC_SR, mono=True)
    audio_duration_sec = float(len(mono_audio)) / SYNC_SR

    audio_features = extract_audio_sync_features(mono_audio, sr=SYNC_SR, hop_length=SYNC_HOP)
    beat_times, _ = _load_beat_map_info(track_dir)

    if len(beat_times) >= 16:
        strategy = "beat_sync_chroma_dtw"
        timings, confidence = align_beat_synchronous_dtw(
            bars=bars,
            audio_features=audio_features,
            beat_times=beat_times,
            audio_duration_sec=audio_duration_sec,
            fps=SYNC_FPS,
        )
    else:
        strategy = "guitar_chroma_dtw"
        tab_features, bar_spans = synthesize_tab_sync_features(
            bars, default_bpm=default_bpm, fps=SYNC_FPS
        )
        timings, confidence = align_features_with_dtw(
            tab_features=tab_features,
            audio_features=audio_features,
            bar_spans=bar_spans,
            audio_duration_sec=audio_duration_sec,
            beat_times=beat_times,
            fps=SYNC_FPS,
        )

    result = TabSyncResult(
        strategy=strategy,
        stem_used=stem_used,
        confidence=confidence,
        offset_sec=timings[0].start_sec if timings else 0.0,
        audio_duration_sec=audio_duration_sec,
        bars=timings,
    )

    try:
        existing_cache: dict[str, Any] = {}
        if cache_path.is_file():
            existing_cache = json.loads(cache_path.read_text(encoding="utf-8"))
        existing_cache[fingerprint] = result.to_dict()
        cache_path.write_text(json.dumps(existing_cache, indent=2), encoding="utf-8")
    except Exception:
        pass

    return result
