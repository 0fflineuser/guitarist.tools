"""Bar-Locked Semi-Markov Dynamic Programming (HSMM / Viterbi) for distortion-proof tab sync."""

from __future__ import annotations

from typing import Any

import numpy as np

from app.engines.tab_extractor.tab_sync_features import (
    build_tab_bar_templates,
    pool_features_to_subbeats,
)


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


def _candidate_bar_durations(nominal_beats: int, n_sub: int) -> list[tuple[int, float]]:
    """Returns candidate audio beat spans `(d, duration_penalty)` for one tab bar."""
    cands: list[tuple[int, float]] = [(nominal_beats, 0.0)]
    if nominal_beats >= 2:
        cands.append((nominal_beats - 1, 0.24 * n_sub))
    cands.append((nominal_beats + 1, 0.24 * n_sub))
    d_15 = int(round(1.5 * nominal_beats))
    if d_15 not in (nominal_beats, nominal_beats + 1):
        cands.append((d_15, 0.34 * n_sub))
    if 2 * nominal_beats != d_15:
        cands.append((2 * nominal_beats, 0.36 * n_sub))
    if nominal_beats >= 4:
        cands.append((nominal_beats // 2, 0.38 * n_sub))
    return cands


def _solve_viterbi_for_cost(
    templates: list[dict[str, Any]],
    frame_cost: np.ndarray,
    bar_slices: list[tuple[int, int]],
    n_beats: int,
    is_downbeat: np.ndarray,
    sub_per_beat: int,
    allow_bar_skips: bool,
) -> tuple[float, list[tuple[int, int]]]:
    """Runs vectorized Bar-Locked Semi-Markov Viterbi DP over all bars and beats."""
    n_bars = len(templates)
    n_slots = frame_cost.shape[1]
    inf = 1e9

    dp = np.full((n_bars + 1, n_beats), inf, dtype=np.float64)
    back_prev = np.full((n_bars + 1, n_beats), -1, dtype=np.int32)
    dp[0, :] = np.where(is_downbeat[:n_beats], -0.05, 0.0)
    db_bonus = np.where(is_downbeat[:n_beats], -0.06, 0.0)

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

        for dur_b, dur_pen in _candidate_bar_durations(nominal_b, n_sub):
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
    Aligns whole tab bars onto the sanitized beat grid via Bar-Locked Semi-Markov Viterbi DP.
    Automatically finds global start/end offsets and optimal semitone shift (e.g. Eb / D tuning).
    Returns `(bar_timings_sec, confidence_0_to_1, semitone_shift)`.
    """
    n_beats = len(beat_times)
    if n_beats < 6 or not bars:
        return [], 0.0, 0

    templates = build_tab_bar_templates(bars, sub_per_beat=sub_per_beat)
    pooled = pool_features_to_subbeats(feats, beat_times, sub_per_beat=sub_per_beat)
    ag_base, ab_base, ao = pooled["gc"], pooled["bc"], pooled["on"]
    aga = (pooled["ga"] > 0.16).astype(np.float32)
    aba = (pooled["ba"] > 0.16).astype(np.float32)
    total_sub = max(1, sum(t["S"] for t in templates))

    best_shift = 0
    best_score = 1e18
    best_spans: list[tuple[int, int]] = []
    best_mean_cost = 1.0

    for shift in try_semitone_shifts:
        ag = np.roll(ag_base, -shift, axis=0) if shift != 0 else ag_base
        ab = np.roll(ab_base, -shift, axis=0) if shift != 0 else ab_base
        frame_cost, slices = _compute_subbeat_frame_cost(
            templates, ag, ab, ao, aga, aba, use_bass=use_bass
        )
        raw_cost, spans = _solve_viterbi_for_cost(
            templates, frame_cost, slices, n_beats, is_downbeat, sub_per_beat, allow_bar_skips
        )
        if not spans:
            continue
        tie_pen = 0.0 if shift == 0 else 0.015 * total_sub
        if raw_cost + tie_pen < best_score:
            best_score = raw_cost + tie_pen
            best_spans = spans
            best_shift = shift
            best_mean_cost = raw_cost / total_sub

    if not best_spans:
        return [], 0.0, 0

    timings = [(float(beat_times[j0]), float(beat_times[j1])) for j0, j1 in best_spans]
    confidence = float(np.clip(1.0 - best_mean_cost, 0.0, 1.0))
    return timings, confidence, best_shift
