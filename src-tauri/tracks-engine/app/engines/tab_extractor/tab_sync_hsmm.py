"""Measure-Locked & Bar-Locked Semi-Markov Dynamic Programming (HSMM / Viterbi) for tab sync."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from app.engines.tab_extractor.tab_sync_features import (
    build_tab_bar_templates,
    pool_features_to_subbeats,
    rescale_beat_grid,
)


DOWNBEAT_BAR_BONUS_PER_SUB = 0.18


@dataclass(frozen=True)
class MeasureAlignmentOutcome:
    """Detailed alignment output from Measure-Locked / Bar-Locked HSMM alignment."""

    timings: list[tuple[float, float]]
    confidence: float
    semitone_shift: int
    beat_grid_scale: float
    alignment_mode: str  # "measure_locked" | "beat_hsmm"
    song_measures_count: int
    downbeat_hit_ratio: float


def select_candidate_grid_scales(
    total_tab_beats: int,
    song_beats_count: int,
) -> tuple[float, ...]:
    """Selects candidate metrical grid scales (1.0x, 0.5x, 2.0x) by comparing tab & song beat counts."""
    if total_tab_beats <= 0 or song_beats_count <= 0:
        return (1.0,)

    ratio = song_beats_count / float(total_tab_beats)
    scales: list[float] = [1.0]
    if ratio >= 1.55:
        scales.append(0.5)
    elif ratio <= 0.68:
        scales.append(2.0)
    return tuple(scales)


def _compute_subbeat_frame_cost(
    templates: list[dict[str, Any]],
    ag: np.ndarray,
    ab: np.ndarray,
    ao: np.ndarray,
    aga: np.ndarray,
    aba: np.ndarray,
    use_bass: bool,
) -> tuple[np.ndarray, list[tuple[int, int]]]:
    """Computes (S_total, M_audio) per-sub-beat alignment cost combining guitar, bass, onsets, and rests."""
    all_tgc = np.concatenate([t["gc"] for t in templates], axis=1)
    all_tbc = np.concatenate([t["bc"] for t in templates], axis=1)
    all_ton = np.concatenate([t["on"] for t in templates], axis=0)
    all_tac = np.concatenate([t["ac"] for t in templates], axis=0)

    sim_g = np.clip(all_tgc.T @ ag, 0.0, 1.0)
    sim_b = np.clip(all_tbc.T @ ab, 0.0, 1.0) if use_bass else sim_g

    t_on = (all_tac > 0.5).astype(np.float32)
    both_g = np.outer(t_on, aga)
    both_b = np.outer(t_on, aba) if use_bass else both_g
    both_sil = np.outer(1.0 - t_on, 1.0 - aga)
    g_mismatch = 1.0 - both_g - both_sil

    onset_cost = np.abs(all_ton[:, None] - ao[None, :])
    harm_cost = (
        np.where(both_b > 0.5, 0.50 * (1.0 - sim_g) + 0.50 * (1.0 - sim_b), 1.0 - sim_g)
        if use_bass
        else (1.0 - sim_g)
    )
    frame_cost = (
        both_g * (0.72 * harm_cost + 0.28 * onset_cost) + both_sil * 0.06 + g_mismatch * 0.92
    ).astype(np.float32)

    slices: list[tuple[int, int]] = []
    cur = 0
    for t in templates:
        slices.append((cur, cur + t["S"]))
        cur += t["S"]
    return frame_cost, slices


def _candidate_bar_durations(
    nominal_beats: int,
    n_sub: int,
    *,
    strict_measure_counts: bool,
) -> list[tuple[int, float]]:
    """Returns candidate audio beat spans `(d, duration_penalty)` for one tab bar."""
    cands: list[tuple[int, float]] = [(nominal_beats, 0.0)]
    step_pen = 0.32 if strict_measure_counts else 0.24
    if nominal_beats >= 2:
        cands.append((nominal_beats - 1, step_pen * n_sub))
    cands.append((nominal_beats + 1, step_pen * n_sub))
    if not strict_measure_counts:
        d_15 = int(round(1.5 * nominal_beats))
        if d_15 not in (nominal_beats, nominal_beats + 1):
            cands.append((d_15, 0.34 * n_sub))
        if 2 * nominal_beats != d_15:
            cands.append((2 * nominal_beats, 0.36 * n_sub))
        if nominal_beats >= 4:
            cands.append((nominal_beats // 2, 0.38 * n_sub))
    return cands


def _compute_acoustic_mean_cost(
    templates: list[dict[str, Any]],
    frame_cost: np.ndarray,
    bar_slices: list[tuple[int, int]],
    spans: list[tuple[int, int]],
    sub_per_beat: int,
) -> float:
    """Computes pure acoustic mean frame cost (in [0, ~1]) without bonus/penalty terms."""
    n_slots = frame_cost.shape[1]
    total_cost = 0.0
    total_sub = 0
    for i, (j0, j1) in enumerate(spans):
        n_sub = templates[i]["S"]
        s0, _ = bar_slices[i]
        dur_b = max(1, j1 - j0)
        u_idx = np.arange(n_sub)
        offs = np.minimum(
            dur_b * sub_per_beat - 1,
            np.round(u_idx * (dur_b * sub_per_beat) / n_sub).astype(np.int32),
        )
        slot_idx = np.minimum(n_slots - 1, j0 * sub_per_beat + offs)
        total_cost += float(frame_cost[s0 + u_idx, slot_idx].sum())
        total_sub += n_sub
    return total_cost / max(1, total_sub)


def align_measure_locked_grid(
    templates: list[dict[str, Any]],
    frame_cost: np.ndarray,
    n_beats: int,
    is_downbeat: np.ndarray,
    sub_per_beat: int,
) -> tuple[float, list[tuple[int, int]], float]:
    """
    Strictly locks every tab bar 1-to-1 onto consecutive beat-map measures with zero internal drift.
    Searches every valid starting beat offset `j0` in O(max_j0 * total_sub) vectorized NumPy ops.
    Returns `(objective_cost, beat_spans, downbeat_hit_ratio)`.
    """
    n_bars = len(templates)
    if n_bars == 0:
        return 1e9, [], 0.0

    bar_beats = np.asarray([int(t["beats"]) for t in templates], dtype=np.int32)
    total_tab_beats = int(bar_beats.sum())
    total_sub = int(frame_cost.shape[0])
    n_slots = int(frame_cost.shape[1])

    max_j0 = min(n_beats - 1 - total_tab_beats, (n_slots - total_sub) // sub_per_beat)
    if max_j0 < 0:
        return 1e9, [], 0.0

    cum_beats = np.concatenate([[0], np.cumsum(bar_beats[:-1])])
    u_all = np.arange(total_sub, dtype=np.int32)
    has_downbeats = bool(np.any(is_downbeat[:n_beats]))
    db_weight = DOWNBEAT_BAR_BONUS_PER_SUB * sub_per_beat if has_downbeats else 0.0

    best_obj = 1e18
    best_j0 = -1
    best_db_ratio = 0.0

    chunk_size = 64
    for start_j in range(0, max_j0 + 1, chunk_size):
        end_j = min(max_j0 + 1, start_j + chunk_size)
        js = np.arange(start_j, end_j, dtype=np.int32)
        slot_idx = (js * sub_per_beat)[:, None] + u_all[None, :]
        acoustic_costs = frame_cost[u_all[None, :], slot_idx].sum(axis=1, dtype=np.float64)

        if has_downbeats:
            bar_starts = js[:, None] + cum_beats[None, :]
            db_hits = is_downbeat[bar_starts].sum(axis=1, dtype=np.float64)
            objs = acoustic_costs - db_weight * db_hits
        else:
            db_hits = np.zeros(len(js), dtype=np.float64)
            objs = acoustic_costs

        local_best = int(np.argmin(objs))
        if float(objs[local_best]) < best_obj:
            best_obj = float(objs[local_best])
            best_j0 = int(js[local_best])
            best_db_ratio = float(db_hits[local_best]) / max(1, n_bars)

    if best_j0 < 0:
        return 1e9, [], 0.0

    spans: list[tuple[int, int]] = []
    cur = best_j0
    for b in bar_beats:
        nxt = cur + int(b)
        spans.append((cur, nxt))
        cur = nxt
    return best_obj, spans, best_db_ratio


def _solve_viterbi_for_cost(
    templates: list[dict[str, Any]],
    frame_cost: np.ndarray,
    bar_slices: list[tuple[int, int]],
    n_beats: int,
    is_downbeat: np.ndarray,
    sub_per_beat: int,
    allow_bar_skips: bool,
    *,
    strict_measure_counts: bool = False,
) -> tuple[float, list[tuple[int, int]]]:
    """Runs vectorized Bar-Locked Semi-Markov Viterbi DP over all bars and beats."""
    n_bars = len(templates)
    n_slots = frame_cost.shape[1]
    inf = 1e9

    dp = np.full((n_bars + 1, n_beats), inf, dtype=np.float64)
    back_prev = np.full((n_bars + 1, n_beats), -1, dtype=np.int32)
    has_downbeats = bool(np.any(is_downbeat[:n_beats]))
    step_bonus = -DOWNBEAT_BAR_BONUS_PER_SUB * sub_per_beat if has_downbeats else 0.0
    dp[0, :] = 0.0
    db_bonus = np.where(is_downbeat[:n_beats], step_bonus, 0.0)

    for i in range(n_bars):
        nominal_b = templates[i]["beats"]
        n_sub = templates[i]["S"]
        s0, _ = bar_slices[i]
        fc_bar = frame_cost[s0 : s0 + n_sub, :]
        u_idx = np.arange(n_sub)
        prev_row = dp[i]

        # Optional skip-bar transition: if user tab omits 1–4 bars mid-song, allow jumping forward at a steep penalty
        if allow_bar_skips and i > 0:
            skip_base = prev_row.copy()
            for skip_bars in (1, 2, 4):
                shift_beats = skip_bars * nominal_b
                if shift_beats < n_beats:
                    jump_cost = skip_base[:-shift_beats] + (0.88 + 0.14 * skip_bars) * n_sub
                    better_skip = jump_cost < prev_row[shift_beats:]
                    if np.any(better_skip):
                        prev_row = prev_row.copy()
                        prev_row[shift_beats:] = np.where(better_skip, jump_cost, prev_row[shift_beats:])

        for dur_b, dur_pen in _candidate_bar_durations(
            nominal_b, n_sub, strict_measure_counts=strict_measure_counts
        ):
            max_j = n_beats - 1 - dur_b
            if max_j < 0:
                continue
            js = np.arange(max_j + 1)
            offs = np.minimum(
                dur_b * sub_per_beat - 1,
                np.round(u_idx * (dur_b * sub_per_beat) / n_sub).astype(np.int32),
            )
            idx_m = (js * sub_per_beat)[:, None] + offs[None, :]
            valid_j = idx_m[:, -1] < n_slots
            if not np.any(valid_j):
                continue
            js_v = js[valid_j]
            emit = fc_bar[u_idx[None, :], idx_m[valid_j]].sum(axis=1) + dur_pen + db_bonus[js_v]
            cand_cost = prev_row[js_v] + emit
            dest = js_v + dur_b
            better = cand_cost < dp[i + 1, dest]
            if np.any(better):
                upd_dest = dest[better]
                dp[i + 1, upd_dest] = cand_cost[better]
                back_prev[i + 1, upd_dest] = js_v[better]

    best_end = int(np.argmin(dp[n_bars]))
    best_total = float(dp[n_bars, best_end])
    if best_total >= inf * 0.5:
        return inf, []

    spans: list[tuple[int, int]] = []
    cur_j = best_end
    for i in range(n_bars, 0, -1):
        prev_j = int(back_prev[i, cur_j])
        if prev_j < 0:
            return inf, []
        spans.append((prev_j, cur_j))
        cur_j = prev_j
    spans.reverse()
    return best_total, spans


def align_measure_anchored_hsmm(
    bars: list[dict[str, Any]],
    feats: dict[str, Any],
    beat_times: np.ndarray,
    is_downbeat: np.ndarray,
    use_bass: bool = True,
    sub_per_beat: int = 2,
    try_semitone_shifts: tuple[int, ...] = (0, -1, 1, -2, 2),
    allow_bar_skips: bool = False,
    dominant_beats_per_bar: int = 4,
    try_grid_scales: bool = True,
) -> MeasureAlignmentOutcome:
    """
    Aligns whole tab bars onto the song's metronome beat map using Measure-Locked Grid search
    paired with Downbeat-Anchored Bar-Locked HSMM across candidate metrical scales (0.5x / 1x / 2x)
    and semitone tuning shifts.
    """
    if len(beat_times) < 6 or not bars:
        return MeasureAlignmentOutcome([], 0.0, 0, 1.0, "beat_hsmm", 0, 0.0)

    templates = build_tab_bar_templates(bars, sub_per_beat=sub_per_beat)
    total_sub = max(1, sum(t["S"] for t in templates))
    total_tab_beats = max(1, sum(t["beats"] for t in templates))
    bpb = max(1, int(dominant_beats_per_bar or 4))

    candidate_scales = (
        select_candidate_grid_scales(total_tab_beats, len(beat_times) - 1)
        if try_grid_scales
        else (1.0,)
    )

    best_rank_score = 1e18
    best_outcome: MeasureAlignmentOutcome | None = None

    for scale in candidate_scales:
        scaled_bt, scaled_db = rescale_beat_grid(beat_times, is_downbeat, scale, dominant_beats_per_bar=bpb)
        n_beats = len(scaled_bt)
        if n_beats < 6:
            continue

        pooled = pool_features_to_subbeats(feats, scaled_bt, sub_per_beat=sub_per_beat)
        ag_base, ab_base, ao = pooled["gc"], pooled["bc"], pooled["on"]
        aga = (pooled["ga"] > 0.16).astype(np.float32)
        aba = (pooled["ba"] > 0.16).astype(np.float32)

        song_beats_avail = max(1, n_beats - 1)
        coverage_ratio = total_tab_beats / float(song_beats_avail)
        is_full_song_match = 0.80 <= coverage_ratio <= 1.22
        scale_tie_pen = 0.0 if abs(scale - 1.0) < 1e-6 else 0.018 * total_sub
        # Gentle coverage prior: when a scale puts song measure count right on top of the tab's length
        coverage_bonus = -0.020 * total_sub if 0.85 <= coverage_ratio <= 1.15 else 0.0
        db_count = int(np.sum(scaled_db))
        song_measures_count = db_count if db_count >= 2 else max(1, int(round(song_beats_avail / bpb)))

        for shift in try_semitone_shifts:
            ag = np.roll(ag_base, -shift, axis=0) if shift != 0 else ag_base
            ab = np.roll(ab_base, -shift, axis=0) if shift != 0 else ab_base
            frame_cost, slices = _compute_subbeat_frame_cost(
                templates, ag, ab, ao, aga, aba, use_bass=use_bass
            )
            shift_pen = 0.0 if shift == 0 else 0.015 * total_sub

            # 1) Strict 1-to-1 Measure-Locked Grid search (zero drift across beat-map measures)
            locked_obj, locked_spans, locked_db_ratio = align_measure_locked_grid(
                templates, frame_cost, n_beats, scaled_db, sub_per_beat
            )
            if locked_spans:
                # Parsimony preference: prefer exact 1-to-1 measure alignment unless flexible HSMM
                # achieves a clearly superior acoustic fit (e.g. genuine beat-tracker glitch or rubato).
                parsimony_bonus = -0.030 * total_sub if is_full_song_match else -0.015 * total_sub
                locked_rank = locked_obj + scale_tie_pen + shift_pen + coverage_bonus + parsimony_bonus
                if locked_rank < best_rank_score:
                    best_rank_score = locked_rank
                    acoustic_mean = _compute_acoustic_mean_cost(
                        templates, frame_cost, slices, locked_spans, sub_per_beat
                    )
                    timings = [(float(scaled_bt[j0]), float(scaled_bt[j1])) for j0, j1 in locked_spans]
                    best_outcome = MeasureAlignmentOutcome(
                        timings=timings,
                        confidence=float(np.clip(1.0 - acoustic_mean, 0.0, 1.0)),
                        semitone_shift=shift,
                        beat_grid_scale=scale,
                        alignment_mode="measure_locked",
                        song_measures_count=song_measures_count,
                        downbeat_hit_ratio=locked_db_ratio,
                    )

            # 2) Flexible Downbeat-Anchored HSMM (handles rubato, dropped beats, or omitted interludes)
            effective_allow_skips = allow_bar_skips and not is_full_song_match
            hsmm_obj, hsmm_spans = _solve_viterbi_for_cost(
                templates,
                frame_cost,
                slices,
                n_beats,
                scaled_db,
                sub_per_beat,
                allow_bar_skips=effective_allow_skips,
                strict_measure_counts=is_full_song_match,
            )
            if hsmm_spans:
                hsmm_rank = hsmm_obj + scale_tie_pen + shift_pen + coverage_bonus
                if hsmm_rank < best_rank_score:
                    best_rank_score = hsmm_rank
                    acoustic_mean = _compute_acoustic_mean_cost(
                        templates, frame_cost, slices, hsmm_spans, sub_per_beat
                    )
                    db_hits = sum(1 for j0, _ in hsmm_spans if bool(scaled_db[j0]))
                    timings = [(float(scaled_bt[j0]), float(scaled_bt[j1])) for j0, j1 in hsmm_spans]
                    best_outcome = MeasureAlignmentOutcome(
                        timings=timings,
                        confidence=float(np.clip(1.0 - acoustic_mean, 0.0, 1.0)),
                        semitone_shift=shift,
                        beat_grid_scale=scale,
                        alignment_mode="beat_hsmm",
                        song_measures_count=song_measures_count,
                        downbeat_hit_ratio=db_hits / max(1, len(hsmm_spans)),
                    )

    if best_outcome is None:
        return MeasureAlignmentOutcome([], 0.0, 0, 1.0, "beat_hsmm", 0, 0.0)
    return best_outcome


def align_bar_locked_hsmm(
    bars: list[dict[str, Any]],
    feats: dict[str, Any],
    beat_times: np.ndarray,
    is_downbeat: np.ndarray,
    use_bass: bool = True,
    sub_per_beat: int = 2,
    try_semitone_shifts: tuple[int, ...] = (0, -1, 1, -2, 2),
    allow_bar_skips: bool = False,
) -> tuple[list[tuple[float, float]], float, int]:
    """
    Backwards-compatible wrapper around `align_measure_anchored_hsmm`.
    Returns `(bar_timings_sec, confidence_0_to_1, semitone_shift)`.
    """
    outcome = align_measure_anchored_hsmm(
        bars=bars,
        feats=feats,
        beat_times=beat_times,
        is_downbeat=is_downbeat,
        use_bass=use_bass,
        sub_per_beat=sub_per_beat,
        try_semitone_shifts=try_semitone_shifts,
        allow_bar_skips=allow_bar_skips,
    )
    return outcome.timings, outcome.confidence, outcome.semitone_shift
