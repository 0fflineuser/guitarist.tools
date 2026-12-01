"""Synchronize existing guitar tablature bars to an extracted song's real audio timeline.

Primary mode: Tuning-Invariant Multi-Stem Fusion (Guitar + Clean Bass Root + Rhythm SuperFlux Onsets)
with Sanitized Beat-Grid Bar-Locked Semi-Markov Viterbi (HSMM).
- Immune to heavy tube distortion, palm-mute chugs, and non-440 Hz / Eb / D Standard tuning.
- Automatically folds phantom Beat This! 2x double-time bursts while preserving real tempo jumps.
- Automatically falls back to IIR frequency-split single-mix mode when separated stems aren't present.
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
from typing import Any

import librosa
import numpy as np

from app.engines.tab_extractor.tab_sync_features import (
    HSMM_HOP,
    HSMM_SR,
    extract_multistem_sync_features,
    sanitize_beat_grid,
    split_mix_into_virtual_stems,
)
from app.engines.tab_extractor.tab_sync_hsmm import align_bar_locked_hsmm

SYNC_SR = 22050
SYNC_HOP = 1024  # ~46.4 ms per frame (used by legacy/no-beat fallback DTW)
SYNC_FPS = SYNC_SR / SYNC_HOP
BEAT_SNAP_TOLERANCE_SEC = 0.075
MIN_BAR_DURATION_SEC = 0.08
CACHE_VERSION = "v3_multistem_hsmm"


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
    tuning_cents: float = 0.0
    semitone_shift: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "strategy": self.strategy,
            "stem_used": self.stem_used,
            "confidence": round(self.confidence, 4),
            "offset_sec": round(self.offset_sec, 4),
            "audio_duration_sec": round(self.audio_duration_sec, 4),
            "tuning_cents": round(self.tuning_cents, 1),
            "semitone_shift": int(self.semitone_shift),
            "bars": [
                {
                    "bar_index": b.bar_index,
                    "start_sec": round(b.start_sec, 4),
                    "end_sec": round(b.end_sec, 4),
                }
                for b in self.bars
            ],
        }


def _find_stem_file(track_dir: Path, names: tuple[str, ...]) -> tuple[str, Path] | None:
    for directory in (track_dir / "stems", track_dir):
        if not directory.is_dir():
            continue
        for stem_name in names:
            for ext in (".wav", ".flac", ".mp3"):
                path = directory / f"{stem_name}{ext}"
                if path.is_file():
                    return stem_name, path
    return None


def select_sync_audio_file(track_dir: Path, preferred_role: str = "rhythm") -> tuple[str, Path]:
    """Pick the cleanest separated guitar stem (or normalized WAV mix fallback) for tab alignment."""
    role = preferred_role.lower().strip()
    candidates = (
        ("guitar", "lead_guitar", "rhythm_guitar", "other")
        if role in ("lead", "solo")
        else ("guitar", "rhythm_guitar", "lead_guitar", "other")
    )
    found = _find_stem_file(track_dir, candidates)
    if found:
        return found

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
    """Compute (13, T) L2-normalized guitar-range CQT chroma + RMS activity (fallback DTW helper)."""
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
        y=mono_audio.astype(np.float32), frame_length=hop_length * 2, hop_length=hop_length
    )[0].astype(np.float32)
    n_frames = min(chroma.shape[1], len(rms))
    chroma, rms = chroma[:, :n_frames], rms[:n_frames]
    p85 = float(np.percentile(rms, 85)) if n_frames > 0 else 0.0
    activity = np.clip(rms / max(p85, 1e-5), 0.0, 1.0)
    norms = np.linalg.norm(chroma, axis=0, keepdims=True)
    chroma_norm = np.where(norms > 1e-6, chroma / np.maximum(norms, 1e-6), 0.0)
    chroma_norm *= (activity > 0.08).astype(np.float32)[None, :]
    return np.vstack([chroma_norm * 0.90, activity[None, :] * 0.45]).astype(np.float32)


def synthesize_tab_sync_features(
    bars: list[dict[str, Any]],
    default_bpm: float = 120.0,
    fps: float = SYNC_FPS,
) -> tuple[np.ndarray, list[tuple[int, int]]]:
    """Render TabBar[] into a frame-level (13, T_tab) matrix for beat-free fallback DTW."""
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
        n_frames = max(2, int(round(beats * (60.0 / current_bpm) * fps)))
        bar_chroma = np.zeros((12, n_frames), dtype=np.float32)
        bar_act = np.zeros(n_frames, dtype=np.float32)

        for col in bar.get("columns", []):
            notes = col.get("notes") or []
            if not notes:
                continue
            step = max(0, int(col.get("stepInBar", 0)))
            f_start = min(n_frames - 1, int(round((step / steps_per_bar) * n_frames)))
            for note in notes:
                midi = int(note.get("midiNote", 40))
                dur_steps = max(1.0, float(note.get("durationSteps") or 1.0))
                f_end = max(
                    f_start + 1,
                    min(n_frames, int(round(((step + dur_steps) / steps_per_bar) * n_frames))),
                )
                w = 0.75 if note.get("tied") else 1.0
                bar_chroma[midi % 12, f_start:f_end] += w
                bar_chroma[(midi + 7) % 12, f_start:f_end] += 0.25 * w
                bar_act[f_start:f_end] = 1.0

        norms = np.linalg.norm(bar_chroma, axis=0, keepdims=True)
        bar_chroma = np.where(norms > 1e-6, bar_chroma / np.maximum(norms, 1e-6), 0.0)
        chroma_blocks.append(bar_chroma)
        activity_blocks.append(bar_act)
        bar_spans.append((cursor_frame, cursor_frame + n_frames))
        cursor_frame += n_frames

    if not chroma_blocks:
        return np.zeros((13, 1), dtype=np.float32), []
    return (
        np.vstack(
            [np.concatenate(chroma_blocks, axis=1) * 0.90, np.concatenate(activity_blocks, axis=0)[None, :] * 0.45]
        ).astype(np.float32),
        bar_spans,
    )


def _finalize_monotonic_timings(
    raw_pairs: list[tuple[float, float]],
    audio_duration_sec: float,
) -> tuple[SyncedBarTiming, ...]:
    timings: list[SyncedBarTiming] = []
    for i, (t_start, t_end) in enumerate(raw_pairs):
        st = max(0.0, min(audio_duration_sec - MIN_BAR_DURATION_SEC, t_start))
        if i > 0:
            prev = timings[-1]
            st = max(prev.start_sec + MIN_BAR_DURATION_SEC, st)
            timings[-1] = SyncedBarTiming(prev.bar_index, prev.start_sec, st)
        en = max(st + MIN_BAR_DURATION_SEC, min(audio_duration_sec, t_end))
        timings.append(SyncedBarTiming(bar_index=i, start_sec=st, end_sec=en))
    return tuple(timings)


def align_features_with_dtw(
    tab_features: np.ndarray,
    audio_features: np.ndarray,
    bar_spans: list[tuple[int, int]],
    audio_duration_sec: float,
    beat_times: list[float] | None = None,
    fps: float = SYNC_FPS,
) -> tuple[tuple[SyncedBarTiming, ...], float]:
    """Fallback frame-level slope-constrained DTW when no beat grid is available."""
    n_tab, n_audio = tab_features.shape[1], audio_features.shape[1]
    if n_tab == 0 or n_audio == 0 or not bar_spans:
        return (), 0.0

    t_c, a_c = tab_features[:12], audio_features[:12]
    t_u = t_c / np.maximum(np.linalg.norm(t_c, axis=0, keepdims=True), 1e-6)
    a_u = a_c / np.maximum(np.linalg.norm(a_c, axis=0, keepdims=True), 1e-6)
    t_act = (tab_features[12] > 0.04).astype(np.float32)
    a_act = (audio_features[12] > 0.04).astype(np.float32)
    both_act = np.outer(t_act, a_act)
    both_sil = np.outer(1.0 - t_act, 1.0 - a_act)
    cost = (both_act * (1.0 - np.clip(t_u.T @ a_u, 0.0, 1.0))) + (both_sil * 0.08) + ((1.0 - both_act - both_sil) * 1.15)

    use_subseq = n_audio >= int(n_tab * 1.02)
    _, wp = librosa.sequence.dtw(
        C=cost.astype(np.float64),
        step_sizes_sigma=np.array([[1, 1], [1, 2], [2, 1]], dtype=np.int32),
        weights_mul=np.array([1.0, 2.25, 2.25], dtype=np.float64),
        subseq=use_subseq,
        backtrack=True,
    )
    path = wp[::-1]
    tab_idx, aud_idx = path[:, 0], path[:, 1]
    tab_to_aud = np.zeros(n_tab, dtype=np.float64)
    counts = np.zeros(n_tab, dtype=np.float64)
    np.add.at(tab_to_aud, tab_idx, aud_idx)
    np.add.at(counts, tab_idx, 1.0)
    valid = counts > 0
    if np.any(valid):
        vf = np.nonzero(valid)[0]
        tab_to_aud = np.interp(np.arange(n_tab), vf, tab_to_aud[valid] / counts[valid])

    pairs: list[tuple[float, float]] = []
    for f0, f1 in bar_spans:
        st = float(tab_to_aud[min(n_tab - 1, max(0, f0))]) / fps
        en = (float(tab_to_aud[min(n_tab - 1, max(0, f1 - 1))]) + 1.0) / fps
        pairs.append((st, en))

    if beat_times:
        beats_arr = np.asarray(sorted(beat_times), dtype=np.float64)
        snapped: list[tuple[float, float]] = []
        for st, en in pairs:
            idx = int(np.searchsorted(beats_arr, st))
            best_t, best_d = st, BEAT_SNAP_TOLERANCE_SEC
            for ci in (idx - 1, idx):
                if 0 <= ci < len(beats_arr) and abs(float(beats_arr[ci]) - st) <= best_d:
                    best_d = abs(float(beats_arr[ci]) - st)
                    best_t = float(beats_arr[ci])
            snapped.append((best_t, en))
        pairs = snapped

    active_mask = np.linalg.norm(t_c[:, tab_idx], axis=0) > 0.1
    if np.any(active_mask):
        dots = np.sum(t_u[:, tab_idx][:, active_mask] * a_u[:, aud_idx][:, active_mask], axis=0)
        conf = float(np.clip(np.mean(dots), 0.0, 1.0))
    else:
        conf = 0.5
    return _finalize_monotonic_timings(pairs, audio_duration_sec), conf


def align_beat_synchronous_dtw(
    bars: list[dict[str, Any]],
    audio_features: np.ndarray,
    beat_times: list[float],
    audio_duration_sec: float,
    fps: float = SYNC_FPS,
) -> tuple[tuple[SyncedBarTiming, ...], float]:
    """Compatibility wrapper aligning tab bars onto beats via Bar-Locked HSMM."""
    if not bars or len(beat_times) < 6:
        return (), 0.0
    g_chr = audio_features[:12]
    g_act = np.clip(audio_features[12] / 0.45, 0.0, 1.0)
    on_env = np.maximum(0.0, np.diff(g_act, prepend=g_act[:1]))
    on_max = float(np.max(on_env)) + 1e-6
    feats = {
        "guitar_chroma": g_chr,
        "bass_chroma": g_chr,
        "onset_env": (on_env / on_max).astype(np.float32),
        "guitar_act": g_act.astype(np.float32),
        "bass_act": g_act.astype(np.float32),
        "fps": fps,
        "duration_sec": audio_duration_sec,
    }
    raw_beats = [{"time": t, "is_downbeat": False} for t in beat_times]
    bt, is_db = sanitize_beat_grid(raw_beats, audio_duration_sec)
    pairs, conf, _ = align_bar_locked_hsmm(
        bars, feats, bt, is_db, use_bass=False, sub_per_beat=2, try_semitone_shifts=(0,)
    )
    return _finalize_monotonic_timings(pairs, audio_duration_sec), conf


def _load_beat_map_beats(track_dir: Path) -> list[dict[str, Any]]:
    beat_path = track_dir / "beat_map.json"
    if not beat_path.is_file():
        return []
    try:
        payload = json.loads(beat_path.read_text(encoding="utf-8"))
        return [b for b in payload.get("beats", []) if isinstance(b, dict) and "time" in b]
    except Exception:
        return []


def _compute_tab_fingerprint(
    bars: list[dict[str, Any]], default_bpm: float, preferred_role: str
) -> str:
    digest = hashlib.sha256()
    digest.update(
        f"{CACHE_VERSION}:{preferred_role}:{round(float(default_bpm), 2)}:{len(bars)}:".encode("utf-8")
    )
    for idx in sorted({0, len(bars) // 2, max(0, len(bars) - 1)}):
        if 0 <= idx < len(bars):
            digest.update(json.dumps(bars[idx], sort_keys=True).encode("utf-8"))
    return digest.hexdigest()[:16]


def _load_cached_result(cache_path: Path, fingerprint: str, expected_bars: int) -> TabSyncResult | None:
    if not cache_path.is_file():
        return None
    try:
        cached = json.loads(cache_path.read_text(encoding="utf-8")).get(fingerprint)
        if not isinstance(cached, dict) or len(cached.get("bars", [])) != expected_bars:
            return None
        return TabSyncResult(
            strategy=str(cached.get("strategy", "multistem_bar_hsmm")),
            stem_used=str(cached.get("stem_used", "guitar+bass")),
            confidence=float(cached.get("confidence", 0.0)),
            offset_sec=float(cached.get("offset_sec", 0.0)),
            audio_duration_sec=float(cached.get("audio_duration_sec", 0.0)),
            tuning_cents=float(cached.get("tuning_cents", 0.0)),
            semitone_shift=int(cached.get("semitone_shift", 0)),
            bars=tuple(
                SyncedBarTiming(int(b["bar_index"]), float(b["start_sec"]), float(b["end_sec"]))
                for b in cached["bars"]
            ),
        )
    except Exception:
        return None


def sync_tab_to_track_dir(
    track_dir: Path,
    bars: list[dict[str, Any]],
    default_bpm: float = 120.0,
    preferred_role: str = "rhythm",
    force: bool = False,
) -> TabSyncResult:
    """Synchronize existing TabBar[] JSON to a track directory using Multi-Stem Bar-Locked HSMM."""
    if not bars:
        return TabSyncResult("multistem_bar_hsmm", "none", 0.0, 0.0, 0.0, ())

    cache_path = track_dir / "tab_sync_cache.json"
    fingerprint = _compute_tab_fingerprint(bars, default_bpm, preferred_role)
    if not force:
        cached = _load_cached_result(cache_path, fingerprint, len(bars))
        if cached is not None:
            return cached

    stem_used, primary_path = select_sync_audio_file(track_dir, preferred_role=preferred_role)
    y_primary, _ = librosa.load(str(primary_path), sr=HSMM_SR, mono=True)
    audio_dur = float(len(y_primary)) / HSMM_SR

    bass_hit = _find_stem_file(track_dir, ("bass",))
    onset_candidates = (
        ("lead_guitar", "guitar") if preferred_role.lower().strip() in ("lead", "solo") else ("rhythm_guitar", "guitar")
    )
    rhythm_hit = _find_stem_file(track_dir, onset_candidates)

    if stem_used in ("normalized", "source") and bass_hit is None:
        y_guitar, y_bass, y_rhythm = split_mix_into_virtual_stems(y_primary, sr=HSMM_SR)
        strategy = "single_mix_bar_hsmm"
        stem_label = f"{stem_used} (virtual split)"
    else:
        y_guitar = y_primary
        y_bass = librosa.load(str(bass_hit[1]), sr=HSMM_SR, mono=True)[0] if bass_hit else None
        y_rhythm = (
            y_primary
            if (rhythm_hit is None or rhythm_hit[1] == primary_path)
            else librosa.load(str(rhythm_hit[1]), sr=HSMM_SR, mono=True)[0]
        )
        strategy = "multistem_bar_hsmm"
        stem_label = f"{stem_used}+bass" if y_bass is not None else stem_used

    feats = extract_multistem_sync_features(y_guitar, y_bass, y_rhythm, sr=HSMM_SR, hop=HSMM_HOP)
    raw_beats = _load_beat_map_beats(track_dir)
    if len(raw_beats) < 12:
        # Pure-DSP fallback beat grid when beat_map.json isn't generated yet
        _, beat_frames = librosa.beat.beat_track(
            onset_envelope=feats["onset_env"], sr=HSMM_SR, hop_length=HSMM_HOP,
            start_bpm=max(50.0, min(220.0, float(default_bpm or 120.0))), trim=False,
        )
        raw_beats = [{"time": float(t), "is_downbeat": False} for t in librosa.frames_to_time(beat_frames, sr=HSMM_SR, hop_length=HSMM_HOP)]

    beat_times, is_db = sanitize_beat_grid(raw_beats, audio_dur)
    timings: tuple[SyncedBarTiming, ...] = ()
    confidence = 0.0
    semitone_shift = 0

    if len(beat_times) >= 8:
        pairs, confidence, semitone_shift = align_bar_locked_hsmm(
            bars=bars,
            feats=feats,
            beat_times=beat_times,
            is_downbeat=is_db,
            use_bass=y_bass is not None,
            sub_per_beat=2,
            allow_bar_skips=True,
        )
        timings = _finalize_monotonic_timings(pairs, audio_dur)

    if not timings:
        strategy = "guitar_chroma_dtw"
        af = extract_audio_sync_features(y_guitar, sr=SYNC_SR, hop_length=SYNC_HOP)
        tf, spans = synthesize_tab_sync_features(bars, default_bpm=default_bpm, fps=SYNC_FPS)
        timings, confidence = align_features_with_dtw(tf, af, spans, audio_dur, fps=SYNC_FPS)

    result = TabSyncResult(
        strategy=strategy,
        stem_used=stem_label,
        confidence=confidence,
        offset_sec=timings[0].start_sec if timings else 0.0,
        audio_duration_sec=audio_dur,
        bars=timings,
        tuning_cents=float(feats.get("tuning_cents", 0.0)),
        semitone_shift=semitone_shift,
    )

    try:
        existing_cache = json.loads(cache_path.read_text(encoding="utf-8")) if cache_path.is_file() else {}
        existing_cache[fingerprint] = result.to_dict()
        cache_path.write_text(json.dumps(existing_cache, indent=2), encoding="utf-8")
    except Exception:
        pass
    return result
